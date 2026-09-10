import type {
  VectorStore,
  VectorStoreCapabilities,
  CollectionSpec,
  VectorRecord,
  VectorMatch,
  VectorQuery,
  VectorId,
  Filter,
  Metric,
} from "../types";
import { similarity, assertDimension } from "../distance";
import { matchesFilter } from "../filter";

interface Collection {
  spec: Required<Pick<CollectionSpec, "name" | "dimension">> & { metric: Metric; options?: Record<string, unknown> };
  records: Map<string, VectorRecord>;
}

const key = (id: VectorId): string => String(id);

/**
 * In-memory reference `VectorStore`. Brute-force KNN — not for production scale,
 * but it implements the FULL contract (all metrics, filtering, dimension lock),
 * so it validates the abstraction and powers tests / local dev with zero infra.
 * Every real backend must behave observably like this one.
 */
export class InMemoryVectorStore implements VectorStore {
  readonly driver = "memory";
  readonly capabilities: VectorStoreCapabilities = {
    metrics: ["cosine", "euclidean", "dotProduct"],
    perQueryMetric: true,
    filtering: true,
    hybrid: false,
    namedVectors: false,
    deleteByFilter: false,
    serverSide: false,
  };

  private collections = new Map<string, Collection>();

  private require(name: string): Collection {
    const c = this.collections.get(name);
    if (!c) throw new Error(`Collection "${name}" does not exist. Call createCollection() first.`);
    return c;
  }

  async createCollection(spec: CollectionSpec): Promise<void> {
    if (this.collections.has(spec.name)) return; // idempotent
    if (!(spec.dimension > 0)) throw new Error(`Collection "${spec.name}": dimension must be a positive integer.`);
    this.collections.set(spec.name, {
      spec: { name: spec.name, dimension: spec.dimension, metric: spec.metric ?? "cosine", options: spec.options },
      records: new Map(),
    });
  }

  async dropCollection(name: string): Promise<void> {
    this.collections.delete(name);
  }

  async hasCollection(name: string): Promise<boolean> {
    return this.collections.has(name);
  }

  async listCollections(): Promise<string[]> {
    return [...this.collections.keys()];
  }

  async upsert(collection: string, records: VectorRecord[]): Promise<number> {
    const c = this.require(collection);
    for (const r of records) {
      assertDimension(r.vector, c.spec.dimension, `upsert into "${collection}"`);
      c.records.set(key(r.id), { id: r.id, vector: r.vector.slice(), payload: r.payload });
    }
    return records.length;
  }

  async delete(collection: string, ids: VectorId[]): Promise<number> {
    const c = this.require(collection);
    let n = 0;
    for (const id of ids) if (c.records.delete(key(id))) n++;
    return n;
  }

  async get(collection: string, ids: VectorId[]): Promise<VectorRecord[]> {
    const c = this.require(collection);
    const out: VectorRecord[] = [];
    for (const id of ids) {
      const r = c.records.get(key(id));
      if (r) out.push(r);
    }
    return out;
  }

  async count(collection: string, filter?: Filter): Promise<number> {
    const c = this.require(collection);
    if (!filter) return c.records.size;
    let n = 0;
    for (const r of c.records.values()) if (matchesFilter(r.payload, filter)) n++;
    return n;
  }

  async query(collection: string, q: VectorQuery): Promise<VectorMatch[]> {
    const c = this.require(collection);
    assertDimension(q.vector, c.spec.dimension, `query on "${collection}"`);
    const metric = q.metric ?? c.spec.metric;
    const topK = q.topK ?? 10;
    const includePayload = q.includePayload !== false; // default true
    const includeVector = q.includeVector === true;

    const scored: VectorMatch[] = [];
    for (const r of c.records.values()) {
      if (q.filter && !matchesFilter(r.payload, q.filter)) continue;
      const score = similarity(metric, q.vector, r.vector);
      if (q.minScore !== undefined && score < q.minScore) continue;
      scored.push({
        id: r.id,
        score,
        ...(includeVector ? { vector: r.vector.slice() } : {}),
        ...(includePayload ? { payload: r.payload } : {}),
      });
    }

    scored.sort((a, b) => b.score - a.score); // higher = more similar
    return scored.slice(0, topK);
  }
}
