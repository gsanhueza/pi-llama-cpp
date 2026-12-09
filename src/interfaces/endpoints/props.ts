/**
 * The structure of llama-server's /props endpoint
 */
export interface PropsEndpoint {
  // Only routers report "router"; single/legacy values are unprobed.
  role?: string;
  max_instances: number;
  models_autoload: boolean;
  model_alias: string;
  model_path: string;
  model_ftype?: string;
  default_generation_settings: Record<string, any>;
  ui_settings: Record<string, any>;
  build_info: string;
  cors_proxy_enabled: boolean;
  connect_code?: string;
}

/**
 * llama-swap returns a different shape for /props (without a model ID):
 * an error response with a `src` that we can use as a trick to detect it.
 */
export interface LlamaSwapPropsError {
  src: "llama-swap";
  error: {
    message: string;
    type: string;
    param: null;
    code: string;
  };
}

/**
 * The structure of llama-server's /props?model=<id> endpoint
 */
export interface PropsModelEndpoint {
  error?: PropsError;
  default_generation_settings: {
    params: Record<string, any>;
    n_ctx: number;
  };
  total_slots: number;
  model_alias: string;
  model_ftype?: string;
  model_path: string;
  modalities: {
    vision: boolean;
    video: boolean;
    audio: boolean;
  };
  media_marker: string;
  endpoint_slots: boolean;
  endpoint_props: boolean;
  endpoint_metrics: boolean;
  ui: boolean;
  ui_settings: Record<string, any>;
  chat_template: string;
  chat_template_tool_use?: string;
  chat_template_caps: {
    supports_object_arguments: boolean;
    supports_parallel_tool_calls: boolean;
    supports_preserve_reasoning: boolean;
    supports_string_content: boolean;
    supports_system_role: boolean;
    supports_tool_calls: boolean;
    supports_tools: boolean;
    supports_typed_content: boolean;
    supports_reasoning_effort: boolean;
    reasoning_effort_levels?: string[];
  };
  bos_token: string;
  eos_token: string;
  build_info: string;
  is_sleeping: boolean;
  cors_proxy_enabled: boolean;
  connect_code?: string;
}

interface PropsError {
  code: number;
  message: string;
  type: string;
}
