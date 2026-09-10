/**
 * @dbcube/vector — portable vector-store abstraction for Dbcube.
 *
 * One `VectorStore` interface (with a capability map) over many backends. This
 * package is storage/search only — turning text into vectors is the AI layer's
 * job (`@dbcube/ai`); orchestration composes the two.
 *
 *   import { InMemoryVectorStore } from "@dbcube/vector";
 *   const store = new InMemoryVectorStore();
 *   await store.createCollection({ name: "docs", dimension: 3, metric: "cosine" });
 *   await store.upsert("docs", [{ id: 1, vector: [0.1, 0.2, 0.3], payload: { lang: "es" } }]);
 *   const hits = await store.query("docs", { vector: [0.1, 0.2, 0.29], topK: 5 });
 */
export { InMemoryVectorStore, PgVectorStore, QdrantStore } from "./stores";
export type { SqlExecutor, PgVectorStoreOptions, QdrantStoreOptions } from "./stores";
export {
  similarity,
  cosineSimilarity,
  l2Distance,
  dot,
  norm,
  assertDimension,
} from "./distance";
export { matchesFilter } from "./filter";
export type {
  VectorStore,
  VectorStoreCapabilities,
  VectorId,
  Metric,
  VectorRecord,
  VectorMatch,
  VectorQuery,
  CollectionSpec,
  Filter,
  FieldCondition,
  FilterValue,
} from "./types";
