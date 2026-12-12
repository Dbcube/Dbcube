import type { AIProvider, ProviderConfig } from "./types";
import { createProvider } from "./providers";

/**
 * Global default AI provider. Configure once; every higher layer reads from
 * here unless a specific database overrides it with its own `embedding`/`agent`
 * provider. Nothing in Dbcube activates AI until this is set (or a per-database
 * provider is configured) — so existing projects are unaffected.
 */
let _default: AIProvider | null = null;
let _defaultConfig: ProviderConfig | null = null;

export interface DbcubeAI {
  configure(config: ProviderConfig): DbcubeAI;
  provider(): AIProvider;
  isConfigured(): boolean;
  config(): ProviderConfig | null;
  reset(): void;
}

export const AI: DbcubeAI = {
  /** Set the global default provider. Returns `AI` for chaining. */
  configure(config: ProviderConfig): DbcubeAI {
    _defaultConfig = config;
    _default = createProvider(config);
    return AI;
  },

  /** The configured default provider. Throws a clear error if unset. */
  provider(): AIProvider {
    if (!_default) {
      throw new Error(
        "Dbcube AI is not configured. Call AI.configure({ provider, apiKey, model }) once at startup."
      );
    }
    return _default;
  },

  /** True once `configure` has run. Callers can branch instead of throwing. */
  isConfigured(): boolean {
    return _default !== null;
  },

  /** The raw config last passed to `configure` (for inspection/debug). */
  config(): ProviderConfig | null {
    return _defaultConfig;
  },

  /** Clear the global provider (mainly for tests). */
  reset(): void {
    _default = null;
    _defaultConfig = null;
  },
};
