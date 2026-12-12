/**
 * @dbcube/ai — L0 provider-agnostic AI contract.
 *
 * A single `AIProvider` interface every backend implements. The developer
 * configures a provider once; higher layers (vector search, RAG) only ever talk
 * to this interface, never to a specific vendor SDK.
 *
 * Design notes:
 *  - Zero runtime dependencies: every driver uses the global `fetch` (Node 18+).
 *  - Capabilities are explicit. Not every provider does everything — e.g.
 *    Anthropic has no embeddings endpoint, so its `capabilities.embed` is false
 *    and callers must pair it with an embedding provider (OpenAI / Ollama).
 */

export type ProviderName = "openai" | "anthropic" | "google" | "ollama" | "mock";

/** What a provider can actually do. Callers branch on this instead of guessing. */
export interface ProviderCapabilities {
  embed: boolean;
  complete: boolean;
  chat: boolean;
  rerank: boolean;
}

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface EmbedOptions {
  /** Override the provider's default embedding model for this call. */
  model?: string;
  signal?: AbortSignal;
}

export interface CompleteOptions {
  /** Override the provider's default chat/generation model for this call. */
  model?: string;
  /** System prompt (steers behavior). Merged with any system messages. */
  system?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface RerankOptions {
  model?: string;
  signal?: AbortSignal;
}

/**
 * The common AI backend. Implemented by every provider driver.
 * `rerank` is optional — presence is also reflected in `capabilities.rerank`.
 */
export interface AIProvider {
  readonly name: ProviderName;
  readonly capabilities: ProviderCapabilities;
  /** The default embedding model this provider will use (if it embeds). */
  readonly embeddingModel?: string;

  /** Turn texts into embedding vectors (one vector per input text). */
  embed(texts: string[], opts?: EmbedOptions): Promise<number[][]>;
  /** Single-prompt completion (sugar over `chat`). */
  complete(prompt: string, opts?: CompleteOptions): Promise<string>;
  /** Multi-turn chat completion. */
  chat(messages: ChatMessage[], opts?: CompleteOptions): Promise<string>;
  /** Optional: score `documents` by relevance to `query` (higher = better). */
  rerank?(query: string, documents: string[], opts?: RerankOptions): Promise<number[]>;
}

// ── Provider configuration (discriminated union on `provider`) ────────────────

export interface OpenAIConfig {
  provider: "openai";
  apiKey: string;
  /** Chat/generation model (default: gpt-4o-mini). */
  model?: string;
  /** Embedding model (default: text-embedding-3-small). */
  embeddingModel?: string;
  /** Override the API base URL (e.g. Azure/OpenAI-compatible gateways). */
  baseURL?: string;
}

export interface AnthropicConfig {
  provider: "anthropic";
  apiKey: string;
  /** Claude model (default: claude-sonnet-5). No embeddings — pair with one. */
  model?: string;
  /** anthropic-version header (default: 2023-06-01). */
  version?: string;
  baseURL?: string;
}

export interface GoogleConfig {
  provider: "google";
  apiKey: string;
  model?: string;
  embeddingModel?: string;
  baseURL?: string;
}

export interface OllamaConfig {
  provider: "ollama";
  /** Ollama server URL (default: http://localhost:11434). */
  url?: string;
  /** Chat model (default: llama3). */
  model?: string;
  /** Embedding model (default: nomic-embed-text). */
  embeddingModel?: string;
}

export interface MockConfig {
  provider: "mock";
  /** Embedding dimension of the deterministic mock embedder (default 64). */
  dimension?: number;
}

export type ProviderConfig =
  | OpenAIConfig
  | AnthropicConfig
  | GoogleConfig
  | OllamaConfig
  | MockConfig;
