# @dbcube/rag

RAG orchestration for [Dbcube](https://dbcube.dev). Composes **@dbcube/ai**
(provider-agnostic AI) and **@dbcube/vector** (portable vector stores) into the
headline methods of the Dbcube **Data + AI ORM** — backend- and
provider-agnostic:

```ts
import { createRagCollection } from "@dbcube/rag";
import { InMemoryVectorStore } from "@dbcube/vector";
import { createProvider } from "@dbcube/ai";

const docs = createRagCollection({
  store: new InMemoryVectorStore(),          // or pgvector / qdrant (same code)
  collection: "docs",
  dimension: 1536,
  embedder: createProvider({ provider: "openai",    apiKey: process.env.OPENAI_API_KEY! }),
  agent:    createProvider({ provider: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY! }),
});

// Ingest: chunk → embed → store (re-adding the same source overwrites it)
await docs.add(manualText, { source: "manual.md", metadata: { lang: "en" } });

// Semantic search
const hits = await docs.search("how do migrations work?", { topK: 5, minScore: 0.75 });

// Grounded answer WITH sources
const { answer, sources } = await docs.answer("How do migrations work?");
// → { answer: "...[1]", sources: [{ id, score, text, source: "manual.md", ... }] }

// Stateful conversation over the collection
const chat = docs.chat();
await chat.ask("How do I create a many-to-many relation?");
await chat.ask("And now explain the pivots?");   // follow-up keeps history + retrieves fresh context
```

## Design

- **Instances are injected.** `RagCollection` receives a `VectorStore` and
  `AIProvider`s — it owns none of them. Swap memory → pgvector → Qdrant, or
  OpenAI → Ollama, without touching orchestration code.
- **Split embedder / agent.** Embeddings and generation are separate providers,
  so Claude (no embeddings API) pairs naturally with OpenAI or Ollama embeddings.
- **Deterministic core.** Chunking (character window + overlap), prompt assembly
  and retrieval are deterministic; the only non-deterministic step is the final
  LLM call — which is exactly what the mock-provider smoke test exploits
  (`bun run test`, zero keys, zero infra).
- **Capability-guarded.** A provider that can't embed is rejected at construction
  with a clear message, not a confusing runtime failure.

## API

| Method | Description |
|---|---|
| `add(text, { source?, metadata? })` | Chunk → embed → upsert. Returns chunk count. |
| `search(query, { topK?, minScore?, filter? })` | Semantic search → `Source[]` (text + score + metadata). |
| `answer(question, opts?)` | Retrieve → grounded prompt → `{ answer, sources }`. |
| `chat()` | `ChatSession` — `ask()` with conversation history. |
| `delete(ids)` / `clear()` | Remove chunks / drop the collection. |
| `chunkText(text, size, overlap)` | The deterministic chunker (exported). |

## License

[Apache-2.0](https://github.com/Dbcube/Dbcube/blob/main/LICENSE)
