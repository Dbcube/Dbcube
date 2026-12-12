/**
 * @dbcube/rag — RAG orchestration for Dbcube.
 *
 * Composes an AI provider (@dbcube/ai) and a vector store (@dbcube/vector) into
 * the headline methods, backend- and provider-agnostic:
 *
 *   import { createRagCollection } from "@dbcube/rag";
 *   import { InMemoryVectorStore } from "@dbcube/vector";
 *   import { createProvider } from "@dbcube/ai";
 *
 *   const docs = createRagCollection({
 *     store: new InMemoryVectorStore(),
 *     collection: "docs",
 *     dimension: 1536,
 *     embedder: createProvider({ provider: "openai", apiKey: process.env.OPENAI_API_KEY! }),
 *     agent:    createProvider({ provider: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY! }),
 *   });
 *
 *   await docs.add(longText, { source: "manual.md" });
 *   const { answer, sources } = await docs.answer("How do migrations work?");
 *
 *   const chat = docs.chat();
 *   await chat.ask("How do I create a many-to-many relation?");
 *   await chat.ask("And now explain the pivots?");
 */
export { RagCollection, createRagCollection } from "./collection";
export { ChatSession } from "./chat";
export { chunkText } from "./chunk";
export { buildRagMessages } from "./prompt";
export type {
  RagCollectionOptions,
  Source,
  AnswerResult,
  SearchOptions,
  AddOptions,
} from "./types";
