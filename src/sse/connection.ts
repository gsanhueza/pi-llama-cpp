// layering trade-off: connection depends on settings/items to get the shared
// polling interval default — avoids duplicating the value across modules.
import { ApiClient } from "../api/client";
import { PollingIntervalSettingsItem } from "../settings/items/pollingInterval";

/**
 * Generic SSE wire layer. Connects to an endpoint, parses SSE `data:` lines,
 * JSON-parses each payload, and calls `onMessage` for each valid event.
 *
 * Reconnects automatically on disconnect until `disconnect()` is called.
 * No knowledge of endpoints, event types, or subscriptions.
 */
export class SSEConnection {
  private abortController: AbortController | null = null;
  private disposed: boolean = false;
  private connected: boolean = false;
  private _onConnectFailed: (() => void) | null = null;
  private _hasReceivedEvents: boolean = false;

  constructor(private readonly apiClient: ApiClient) {}

  /**
   * Connects to the SSE endpoint and keeps it open, reconnecting with a
   * fixed delay until `disconnect()` is called.
   *
   * @param endpoint - Full URL (e.g., "http://127.0.0.1:9931/models/sse")
   * @param onMessage - Called with parsed JSON data for each `data:` line
   * @param signal - Optional AbortSignal for external cancellation
   */
  connect(
    endpoint: string,
    onMessage: (data: unknown) => void,
    signal?: AbortSignal,
  ): void {
    if (this.connected) return;
    this.disposed = false;
    this._onConnectFailed = null;
    this._hasReceivedEvents = false;

    let abortController: AbortController | null = this.abortController;

    const loop = async (): Promise<void> => {
      while (!this.disposed) {
        if (abortController?.signal.aborted) return;
        if (signal?.aborted) return;
        abortController = new AbortController();
        this.abortController = abortController;

        let body: ReadableStream<Uint8Array>;
        try {
          const response = await this.apiClient.stream(
            endpoint,
            abortController.signal,
          );
          body = response.body!;
        } catch {
          if (
            this.disposed ||
            abortController.signal.aborted ||
            signal?.aborted
          )
            return;
          this.notifyConnectFailed();
          await this.delay(PollingIntervalSettingsItem.defaultValue);
          continue;
        }

        this.connected = true;

        await this.consume(body, onMessage);

        if (this.disposed || abortController.signal.aborted || signal?.aborted)
          return;
        // Stream ended: reconnect
        await this.delay(PollingIntervalSettingsItem.defaultValue);
      }
    };

    loop();
  }

  /**
   * Sets a callback to be called when the connection fails before
   * any event is received.
   *
   * @param callback - Called once when connection fails
   */
  setOnConnectFailed(callback: () => void): void {
    this._onConnectFailed = callback;
  }

  /**
   * Disconnects from the SSE endpoint and stops reconnection.
   */
  disconnect(): void {
    this.disposed = true;
    this.abortController?.abort();
    this.abortController = null;
    this.connected = false;
  }

  private delay(ms: number): Promise<void> {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  private async consume(
    body: ReadableStream<Uint8Array>,
    onMessage: (data: unknown) => void,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        let newlineIndex: number;
        while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          this.handleLine(line, onMessage);
        }
      }
      // Flush a trailing data line that lacked its event-terminating newline
      if (buffer) this.handleLine(buffer, onMessage);
    } catch {
      // Stream aborted or network error
    } finally {
      reader.releaseLock();
    }
  }

  private handleLine(line: string, onMessage: (data: unknown) => void): void {
    if (!line.startsWith("data:")) return;

    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;

    try {
      const data = JSON.parse(payload);
      this._hasReceivedEvents = true;
      onMessage(data);
    } catch {
      // Invalid JSON, ignore
    }
  }

  private notifyConnectFailed(): void {
    if (!this._hasReceivedEvents && this._onConnectFailed) {
      this._onConnectFailed();
    }
  }
}
