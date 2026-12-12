import type { AIProvider } from "@dbcube/ai";
import type { VectorStore, Metric, Filter, VectorId } from "@dbcube/vector";

/** Everything a RAG collection needs. Instances (store/providers) are injected — RAG orchestrates, it doesn't own them. */
export interface RagCollectionOptions {
  /** The vector store backing this collection (memory / pgvector / qdrant / ...). */
  store: VectorStore;
  /** Collection/table name inside the store. */
  collection: string;
  /** Provider used to embed text. MUST support embeddings. */
  embedder: AIProvider;
  /** Provider used to generate answers (answer/chat). Optional until you call them. */
  agent?: AIProvider;
  /** Embedding dimension — locked for the collection. */
  dimension: number;
  /** Similarity metric (default "cosine"). */
  metric?: Metric;
  /** Chunking parameters for `add`/`import`. */
  chunk?: { size?: number; overlap?: number };
}

/** A retrieved chunk with its similarity score and metadata. */
export interface Source {
  id: VectorId;
  /** Normalized similarity (higher = closer). */
  score: number;
  /** The chunk text. */
  text: string;
  /** Where the chunk came from (file name, doc id, ...). */
  source?: string;
  /** Any extra metadata stored with the chunk. */
  [key: string]: unknown;
}

export interface AnswerResult {
  answer: string;
  sources: Source[];
}

export interface SearchOptions {
  topK?: number;
  minScore?: number;
  filter?: Filter;
  /** Per-query metric override (requires the store's `perQueryMetric` capability). */
  metric?: Metric;
}

export interface AddOptions {
  /** A stable name for the document — chunk ids are derived from it (re-adding overwrites). */
  source?: string;
  /** Extra metadata attached to every chunk of this document (filterable). */
  metadata?: Record<string, unknown>;
}
