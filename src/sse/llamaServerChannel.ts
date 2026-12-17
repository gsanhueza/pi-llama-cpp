import type { ServerSettingsResolver } from "../interfaces/server";
import { ApiClient } from "../api/client";
import { SSEConnection } from "./connection";
import {
  DownloadProgressData,
  ProgressData,
  SSECallback,
  SSECleanup,
  SSEEvent,
  SSEEventType,
  StatusChangeData,
} from "./types";

/**
 * SSE channel for llama-server's `/models/sse` endpoint.
 *
 * Creates and owns a single `SSEConnection`, parses llama-server events
 * (`status_change`, `download_progress`), and provides model-based
 * subscriptions for progress and status tracking.
 */
export class LlamaServerChannel {
  private connection: SSEConnection | null = null;
  private modelCallbacks: Map<string, SSECallback[]> = new Map();
  private sseSupported: boolean | null = null;
  /** Settle functions of live `subscribeToStatus` waits, for `disconnect()`. */
  private pendingSettles = new Set<(reason: Error) => void>();

  constructor(
    private readonly baseUrl: string,
    private readonly apiClient: ApiClient,
    private readonly resolver: ServerSettingsResolver,
  ) {}

  /**
   * The SSE endpoint URL.
   */
  private get sseEndpoint(): string {
    return `${this.baseUrl}/models/sse`;
  }

  /**
   * Probes the SSE endpoint to check if it's supported.
   * Result is cached for the lifetime of the channel.
   * Respects the `enableSSE` setting to force polling fallback.
   *
   * @returns true if SSE is supported
   */
  async probeSSE(): Promise<boolean> {
    if (!(await this.resolver.resolveEnableSSE())) return false;
    if (this.sseSupported !== null) return this.sseSupported;

    try {
      const response = await this.apiClient.stream(
        this.sseEndpoint,
        AbortSignal.timeout(await this.resolver.resolveServerTimeout()),
      );
      this.sseSupported =
        response.ok &&
        !!response.headers.get("content-type")?.includes("text/event-stream");
      // Consume the body so the server knows we're done — prevents a lingering
      // unread stream on the wire (the SSEConnection path consumes the body normally).
      await response.body?.cancel();
    } catch {
      this.sseSupported = false;
    }

    return this.sseSupported;
  }

  /**
   * Subscribes to SSE events for a specific model.
   * Creates a shared connection if not already created.
   * Aggregates multiple callbacks into one subscription.
   *
   * @param modelId - The model ID to subscribe to
   * @param callback - Callback to receive SSE events
   * @returns A cleanup function to unsubscribe
   */
  private subscribeToSSE(
    modelId: string,
    callback: (event: SSEEvent) => void,
  ): SSECleanup {
    // Aggregate callbacks for this model
    const callbacks = this.modelCallbacks.get(modelId) ?? [];
    callbacks.push(callback);
    this.modelCallbacks.set(modelId, callbacks);

    // Create SSE connection if not already created
    if (!this.connection) {
      this.connection = new SSEConnection(this.apiClient, () =>
        this.resolver.resolvePollingInterval(),
      );
      this.connection.connect(this.sseEndpoint, (data: unknown) => {
        const event: SSEEvent = {
          event: (data as SSEEvent).event ?? "unknown",
          model: (data as SSEEvent).model ?? "*",
          data: (data as SSEEvent).data,
        };
        this.dispatch(event);
      });
    }

    return () => {
      const list = this.modelCallbacks.get(modelId);
      if (list) {
        const idx = list.indexOf(callback);
        if (idx !== -1) list.splice(idx, 1);
        if (list.length === 0) {
          this.modelCallbacks.delete(modelId);
        }
      }
    };
  }

  /**
   * Dispatches an SSE event to all matching subscribers.
   */
  private dispatch(event: SSEEvent): void {
    // Dispatch to model-specific subscriber
    const modelCallback = this.modelCallbacks.get(event.model);
    if (modelCallback) {
      for (const cb of modelCallback) cb(event);
    }

    // Also dispatch to wildcard subscriber if present
    const wildcardCallback = this.modelCallbacks.get("*");
    if (wildcardCallback && event.model !== "*") {
      for (const cb of wildcardCallback) cb(event);
    }
  }

  /**
   * Subscribes to SSE progress events for a specific model.
   * Parses SSE events and calls the progress callback with percentage and stage.
   *
   * @param modelId - The model ID to subscribe to
   * @param onProgress - Callback to receive progress updates (percentage 0-100, stage name)
   * @returns A cleanup function to unsubscribe
   */
  subscribeToProgress(
    modelId: string,
    onProgress: (percentage: number, stage?: string) => void,
  ): SSECleanup {
    // Track download progress across multiple URLs
    let totalDownloaded = 0;
    let totalToDownload = 0;

    return this.subscribeToSSE(modelId, (event: SSEEvent) => {
      if (event.event === SSEEventType.status_change && event.data) {
        const data = event.data as unknown as StatusChangeData;

        if (data.status === "loading" && data.progress) {
          const progress = data.progress as ProgressData;
          const percentage = Math.round(progress.value * 100);
          onProgress(percentage, progress.current);
        } else if (data.status === "loaded" || data.status === "failed") {
          // Reset download tracking on final state
          totalDownloaded = 0;
          totalToDownload = 0;
        }
      } else if (event.event === SSEEventType.download_progress && event.data) {
        const downloadData = event.data as DownloadProgressData;
        totalDownloaded = 0;
        totalToDownload = 0;

        for (const urlData of Object.values(downloadData)) {
          totalDownloaded += urlData.done;
          totalToDownload += urlData.total;
        }

        if (totalToDownload > 0) {
          const percentage = Math.round(
            (totalDownloaded / totalToDownload) * 100,
          );
          onProgress(percentage, "downloading");
        }
      }
    });
  }

  /**
   * Subscribes to SSE status change events for a specific model.
   * Resolves with the final status string once the model reaches a terminal state.
   * Rejects immediately if the connection fails before any event is received.
   *
   * @param modelId - The model ID to subscribe to
   * @returns Promise that resolves with the final status string
   */
  async subscribeToStatus(modelId: string): Promise<StatusChangeData> {
    // Read outside the executor: a throw here must reject the promise, not
    // leave it pending forever (an async executor swallows rejections).
    const pollingTimeout = await this.resolver.resolvePollingTimeout();
    return new Promise<StatusChangeData>((resolve, reject) => {
      let settled = false;
      // Single exit path: clears the timer, unsubscribes the SSE callback
      // and removes the connect-failed callback exactly once.
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        this.pendingSettles.delete(settleFn);
        clearTimeout(timeout);
        cleanup();
        offConnectFailed();
        fn();
      };
      const settleFn = (reason: Error) => settle(() => reject(reason));

      const timeout = setTimeout(
        () => settleFn(new Error(`SSE status timeout for model: ${modelId}`)),
        pollingTimeout,
      );
      const cleanup = this.subscribeToSSE(modelId, (event: SSEEvent) => {
        if (event.event === SSEEventType.status_change && event.data) {
          const data = event.data as unknown as StatusChangeData;
          if (["loaded", "unloaded", "failed"].includes(data.status)) {
            settle(() => resolve(data));
          }
        }
      });

      // Reject immediately if the connection fails before any event is
      // received. Per-wait callback on the shared connection — concurrent
      // waits each get their own rejection.
      const offConnectFailed =
        this.connection?.setOnConnectFailed(() => {
          settleFn(new Error(`SSE connection failed for model: ${modelId}`));
        }) ?? ((): (() => void) => () => {})();

      this.pendingSettles.add(settleFn);
    });
  }

  /**
   * Disconnects the SSE connection and cleans up all subscriptions.
   * Pending `subscribeToStatus` waits reject immediately instead of
   * hanging until their timers fire.
   */
  disconnect(): void {
    const settles = [...this.pendingSettles];
    this.pendingSettles.clear();
    for (const settle of settles) {
      settle(new Error("SSE disconnected"));
    }
    this.modelCallbacks.clear();
    if (this.connection) {
      this.connection.disconnect();
      this.connection = null;
    }
  }
}
