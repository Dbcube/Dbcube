import type { AIProvider } from "@dbcube/ai";
import type { VectorStore, VectorMatch, Metric } from "@dbcube/vector";
import type { RagCollectionOptions, Source, AnswerResult, SearchOptions, AddOptions } from "./types";
import { chunkText } from "./chunk";
import { buildRagMessages } from "./prompt";
import { ChatSession } from "./chat";

function toSource(m: VectorMatch): Source {
  const payload = (m.payload ?? {}) as Record<string, unknown>;
  const { text, source, ...rest } = payload;
  return {
    id: m.id,
    score: m.score,
    text: typeof text === "string" ? text : "",
    ...(typeof source === "string" ? { source } : {}),
    ...rest,
  };
}

/**
 * A RAG-enabled collection: chunk → embed → store, semantic search, and grounded
 * answers with sources — all over an injected `VectorStore` + `AIProvider`s, so
 * it works identically on memory / pgvector / qdrant and with any AI provider.
 */
export class RagCollection {
  private readonly store: VectorStore;
  private readonly name: string;
  private readonly embedder: AIProvider;
  private readonly agent?: AIProvider;
  private readonly dimension: number;
  private readonly metric: Metric;
  private readonly chunkSize: number;
  private readonly chunkOverlap: number;
  private ensured = false;

  constructor(opts: RagCollectionOptions) {
    if (!opts.embedder.capabilities.embed) {
      throw new Error(
        `Embedding provider "${opts.embedder.name}" cannot embed. Use OpenAI or Ollama for embeddings ` +
          `(Anthropic has no embeddings API — pair it as the \`agent\` instead).`
      );
    }
    this.store = opts.store;
    this.name = opts.collection;
    this.embedder = opts.embedder;
    this.agent = opts.agent;
    this.dimension = opts.dimension;
    this.metric = opts.metric ?? "cosine";
    this.chunkSize = opts.chunk?.size ?? 800;
    this.chunkOverlap = opts.chunk?.overlap ?? 100;
  }

  /** Create the underlying collection if needed (idempotent). */
  async ensure(): Promise<void> {
    if (this.ensured) return;
    await this.store.createCollection({ name: this.name, dimension: this.dimension, metric: this.metric });
    this.ensured = true;
  }

  /**
   * Ingest raw text: chunk → embed → upsert. Returns the number of chunks stored.
   * Chunk ids derive from `source`, so re-adding the same source overwrites it.
   */
  async add(text: string, opts: AddOptions = {}): Promise<number> {
    await this.ensure();
    const chunks = chunkText(text, this.chunkSize, this.chunkOverlap);
    if (chunks.length === 0) return 0;

    const vectors = await this.embedder.embed(chunks);
    const source = opts.source ?? "doc";
    const records = chunks.map((chunk, i) => ({
      id: `${source}:${i}`,
      vector: vectors[i]!,
      payload: { text: chunk, source, chunkIndex: i, ...(opts.metadata ?? {}) },
    }));
    return this.store.upsert(this.name, records);
  }

  /** Semantic search: embed the query, return the closest chunks with scores. */
  async search(query: string, opts: SearchOptions = {}): Promise<Source[]> {
    const [qv] = await this.embedder.embed([query]);
    return this.searchVector(qv!, opts);
  }

  /** Search with an ALREADY-COMPUTED embedding (skips the embedder). */
  async searchVector(vector: number[], opts: SearchOptions = {}): Promise<Source[]> {
    await this.ensure();
    const matches = await this.store.query(this.name, {
      vector,
      topK: opts.topK ?? 5,
      minScore: opts.minScore,
      filter: opts.filter,
      metric: opts.metric,
      includePayload: true,
    });
    return matches.map(toSource);
  }

  /** Find records similar to an EXISTING record (excluded from the results). */
  async similarTo(id: string | number, opts: SearchOptions = {}): Promise<Source[]> {
    await this.ensure();
    const [rec] = await this.store.get(this.name, [id]);
    if (!rec) throw new Error(`similarTo: id "${id}" not found in collection "${this.name}".`);
    const topK = opts.topK ?? 5;
    const res = await this.searchVector(rec.vector, { ...opts, topK: topK + 1 });
    return res.filter((s) => String(s.id) !== String(id)).slice(0, topK);
  }

  /** Retrieve, ground, generate. Returns the answer plus the sources it used. */
  async answer(question: string, opts: SearchOptions = {}): Promise<AnswerResult> {
    const agent = this.requireAgent();
    const sources = await this.search(question, opts);
    const answer = await agent.chat(buildRagMessages(question, sources));
    return { answer, sources };
  }

  /** Start a stateful conversation that keeps retrieving from this collection. */
  chat(): ChatSession {
    return new ChatSession(this, this.requireAgent());
  }

  /** Remove chunks by their ids. */
  async delete(ids: (string | number)[]): Promise<number> {
    return this.store.delete(this.name, ids);
  }

  /** Drop all vectors for this collection. */
  async clear(): Promise<void> {
    await this.store.dropCollection(this.name);
    this.ensured = false;
  }

  private requireAgent(): AIProvider {
    if (!this.agent) {
      throw new Error(
        "No `agent` provider configured. Pass `agent` (e.g. Anthropic or OpenAI) to use answer()/chat()."
      );
    }
    return this.agent;
  }
}

/** Convenience factory. */
export function createRagCollection(opts: RagCollectionOptions): RagCollection {
  return new RagCollection(opts);
}
