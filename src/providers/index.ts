import type { AIProvider, ProviderConfig } from "../types";
import { createOpenAIProvider } from "./openai";
import { createAnthropicProvider } from "./anthropic";
import { createOllamaProvider } from "./ollama";
import { createMockProvider } from "./mock";

/**
 * Build an `AIProvider` from a config object. This is the single place that maps
 * a provider name to its driver, so adding a backend is a one-line change.
 */
export function createProvider(cfg: ProviderConfig): AIProvider {
  switch (cfg.provider) {
    case "openai":
      return createOpenAIProvider(cfg);
    case "anthropic":
      return createAnthropicProvider(cfg);
    case "ollama":
      return createOllamaProvider(cfg);
    case "mock":
      return createMockProvider(cfg);
    case "google":
      // Planned. Kept in the type union so config typing is future-proof.
      throw new Error("The 'google' (Gemini) provider is planned but not implemented yet.");
    default: {
      const p = (cfg as { provider?: string }).provider;
      throw new Error(`Unknown AI provider: ${String(p)}`);
    }
  }
}

export { createOpenAIProvider, createAnthropicProvider, createOllamaProvider, createMockProvider };
