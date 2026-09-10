/**
 * @dbcube/vector — L1 portable vector-store contract.
 *
 * ONE `VectorStore` interface that pgvector, Qdrant, Pinecone, Weaviate, Milvus
 * and an in-memory reference store all implement. Higher layers (the query
 * builder's `.search/.vector/.topK/...` methods, and RAG) talk only to this
 * interface. Backends declare what they can do via `capabilities`, so the API
 * degrades gracefully where a backend can't do something (e.g. no filtering).
 *
 * This package is storage/search only — it never turns text into vectors. That
 * is the AI layer's job (`@dbcube/ai`); orchestration composes the two.
 */

export type VectorId = string | number;

/** Similarity metric. Scores are ALWAYS normalized so higher = more similar. */
export type Metric = "cosine" | "euclidean" | "dotProduct";

export interface VectorRecord {
  id: VectorId;
  vector: number[];
  /** Arbitrary metadata stored alongside the vector (filterable). */
  payload?: Record<string, unknown>;
}

export interface VectorMatch {
  id: VectorId;
  /** Normalized similarity — higher = closer. See `distance.ts` for per-metric mapping. */
  score: number;
  vector?: number[];
  payload?: Record<string, unknown>;
}

// ── Portable filter AST (a small, backend-mappable subset) ────────────────────

export type FilterValue = string | number | boolean | null;

/** Per-field condition: a bare value means equality, or an operator object. */
export type FieldCondition =
  | FilterValue
  | {
      eq?: FilterValue;
      ne?: FilterValue;
      in?: FilterValue[];
      nin?: FilterValue[];
      gt?: number;
      gte?: number;
      lt?: number;
      lte?: number;
    };

/** `{ field: condition, ... }` = implicit AND; or explicit `{ and: [...] }` / `{ or: [...] }`. */
export type Filter =
  | { [field: string]: FieldCondition }
  | { and: Filter[] }
  | { or: Filter[] };

// ── Query ─────────────────────────────────────────────────────────────────────

export interface VectorQuery {
  /** The query embedding. */
  vector: number[];
  /** Max results (default 10). */
  topK?: number;
  /** Drop matches below this normalized score. */
  minScore?: number;
  /** Override the collection's default metric. */
  metric?: Metric;
  /** Payload filter (requires `capabilities.filtering`). */
  filter?: Filter;
  /** Return the stored vector on each match (default false). */
  includeVector?: boolean;
  /** Return the payload on each match (default true). */
  includePayload?: boolean;
}

// ── Collection lifecycle ────────────────────────────────────────────────────────

export interface CollectionSpec {
  name: string;
  /** Embedding dimension. LOCKED per collection — mixing dims is invalid. */
  dimension: number;
  /** Default metric for queries against this collection (default "cosine"). */
  metric?: Metric;
  /** Free-form backend hints (e.g. HNSW params). Ignored by backends that don't use them. */
  options?: Record<string, unknown>;
}

// ── Capabilities: what a backend can actually do ────────────────────────────────

export interface VectorStoreCapabilities {
  /** Metrics the backend supports natively. */
  metrics: Metric[];
  /**
   * Whether the metric can be overridden PER QUERY. Some backends (Qdrant) fix
   * the metric at collection creation; there `VectorQuery.metric` must match the
   * collection's metric or the driver throws.
   */
  perQueryMetric: boolean;
  /** Payload filtering inside queries. */
  filtering: boolean;
  /** Native hybrid (full-text + vector) fusion. */
  hybrid: boolean;
  /** Multiple named vector fields per record (enables `.vector("image_embedding", ...)`). */
  namedVectors: boolean;
  /** Delete by filter (not just by id). */
  deleteByFilter: boolean;
  /** Max supported dimension, if any. */
  maxDimension?: number;
  /** true = durable server-backed store; false = in-process (e.g. memory). */
  serverSide: boolean;
}

// ── The store ───────────────────────────────────────────────────────────────────

export interface VectorStore {
  /** Backend id, e.g. "memory" | "pgvector" | "qdrant". */
  readonly driver: string;
  readonly capabilities: VectorStoreCapabilities;

  /** Optional lifecycle hooks (connect / disconnect). */
  init?(): Promise<void>;
  close?(): Promise<void>;

  // collections
  createCollection(spec: CollectionSpec): Promise<void>;
  dropCollection(name: string): Promise<void>;
  hasCollection(name: string): Promise<boolean>;
  listCollections(): Promise<string[]>;

  // data — returns the number of records affected
  upsert(collection: string, records: VectorRecord[]): Promise<number>;
  delete(collection: string, ids: VectorId[]): Promise<number>;
  get(collection: string, ids: VectorId[]): Promise<VectorRecord[]>;
  count(collection: string, filter?: Filter): Promise<number>;

  // search
  query(collection: string, q: VectorQuery): Promise<VectorMatch[]>;
}
