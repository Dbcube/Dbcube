/**
 * @dbcube/ai — provider-agnostic AI layer for Dbcube.
 *
 * Configure a provider once; the rest of Dbcube (vector search, RAG, chat)
 * talks only to the common `AIProvider` interface — never to a vendor SDK.
 *
 *   import { AI } from "@dbcube/ai";
 *   AI.configure({ provider: "openai", apiKey: process.env.OPENAI_API_KEY! });
 *   const [vec] = await AI.provider().embed(["hello world"]);
 */
export { AI } from "./config";
export { createProvider, createOpenAIProvider, createAnthropicProvider, createOllamaProvider, createMockProvider } from "./providers";
export type {
  AIProvider,
  ProviderName,
  ProviderCapabilities,
  ProviderConfig,
  OpenAIConfig,
  AnthropicConfig,
  GoogleConfig,
  OllamaConfig,
  MockConfig,
  ChatRole,
  ChatMessage,
  EmbedOptions,
  CompleteOptions,
  RerankOptions,
} from "./types";
