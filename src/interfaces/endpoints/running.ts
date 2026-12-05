/**
 * The structure of llama-swap's /running endpoint, which reports the real
 * process state of every model that is not stopped or shut down — including
 * `starting`, which /v1/models' binary loaded/unloaded status hides.
 */
export interface RunningEndpoint {
  running: RunningModel[];
}

export interface RunningModel {
  model: string;
  state: "starting" | "ready" | "stopping" | string;
  cmd?: string;
  proxy?: string;
  ttl?: number;
  name?: string;
  description?: string;
}
