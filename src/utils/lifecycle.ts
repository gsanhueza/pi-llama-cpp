import { Mode } from "../enums/mode";

/**
 * Whether a server mode supports on-demand model lifecycle operations.
 *
 * Router and llama-swap servers can load and unload models at runtime.
 * Single and legacy servers load their model when the process starts and
 * their `unloadModel` is a no-op, so unload/reload are not offered for them.
 *
 * @param mode The server mode
 * @returns True when unload/reload are meaningful for that mode
 */
export const supportsModelLifecycle = (mode: Mode): boolean =>
  mode === Mode.ROUTER || mode === Mode.LLAMASWAP;
