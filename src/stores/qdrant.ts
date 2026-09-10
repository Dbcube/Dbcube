import { createHash } from "node:crypto";
import type {
  VectorStore,
  VectorStoreCapabilities,
  CollectionSpec,
  VectorRecord,
  VectorMatch,
  VectorQuery,
  VectorId,
  Filter,
  FieldCondition,
  FilterValue,
  Metric,
} from "../types";
import { assertDimension } from "../distance";

export interface QdrantStoreOptions {
  /** Qdrant REST URL (default http://localhost:6333). */
  url?: string;
  /** API key (Qdrant Cloud / secured instances). */
  apiKey?: string;
  /** Optional prefix for collection names inside Qdrant (default ""). */
  collectionPrefix?: string;
}

const METRIC_TO_QDRANT: Record<Metric, string> = {
  cosine: "Cosine",
  euclidean: "Euclid",
  dotProduct: "Dot",
};
const QDRANT_TO_METRIC: Record<string, Metric> = {
  Cosine: "cosine",
  Euclid: "euclidean",
  Dot: "dotProduct",
};

/** Reserved payload key where the ORIGINAL id is preserved for string ids. */
const ORIGINAL_ID_KEY = "__dbcube_id";

/**
 * Qdrant only accepts unsigned-int or UUID point ids. Arbitrary string ids
 * (e.g. "manual.md:0") are mapped to a DETERMINISTIC UUID (sha1-derived), and
 * the original id is preserved in the payload so reads return it unchanged.
 * This is exactly the kind of backend quirk the driver layer must absorb —
 * callers never see it.
 */
function toQdrantId(id: VectorId): { qid: number | string; original?: string } {
  if (typeof id === "number" && Number.isInteger(id) && id >= 0) return { qid: id };
  const s = String(id);
  const h = createHash("sha1").update(s).digest("hex"); // 40 hex chars
  const uuid =
    `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-` +
    `${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
  return { qid: uuid, original: s };
}

/** Restore the caller-facing id and strip the reserved key from the payload. */
function fromQdrantPoint(point: { id: number | string; payload?: Record<string, unknown> | null }): {
  id: VectorId;
  payload?: Record<string, unknown>;
} {
  const payload = point.payload ?? undefined;
  if (payload && typeof payload[ORIGINAL_ID_KEY] === "string") {
    const { [ORIGINAL_ID_KEY]: original, ...rest } = payload;
    return { id: original as string, payload: rest };
  }
  return { id: point.id, payload };
}

/**
 * Qdrant backend for the Dbcube `VectorStore` contract. Pure REST via native
 * `fetch` — zero dependencies. Notable capability differences vs pgvector:
 * the metric is FIXED per collection (`perQueryMetric: false`), and scores are
 * re-normalized so the contract's "higher = more similar" always holds
 * (Euclid distances become `1/(1+d)`).
 */
export class QdrantStore implements VectorStore {
  readonly driver = "qdrant";
  readonly capabilities: VectorStoreCapabilities = {
    metrics: ["cosine", "euclidean", "dotProduct"],
    perQueryMetric: false, // Qdrant fixes the metric at collection creation
    filtering: true,
    hybrid: false,
    namedVectors: false,
    deleteByFilter: false,
    serverSide: true,
  };

  private readonly base: string;
  private readonly apiKey?: string;
  private readonly prefix: string;
  private specs = new Map<string, { dimension: number; metric: Metric }>();

  constructor(opts: QdrantStoreOptions = {}) {
    this.base = (opts.url ?? "http://localhost:6333").replace(/\/$/, "");
    this.apiKey = opts.apiKey;
    this.prefix = opts.collectionPrefix ?? "";
  }

  private name(collection: string): string {
    return `${this.prefix}${collection}`;
  }

  private async http<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { "api-key": this.apiKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.status?.error ?? JSON.stringify(json);
      throw new Error(`Qdrant ${method} ${path} failed (HTTP ${res.status}): ${msg}`);
    }
    return json.result as T;
  }

  private async spec(collection: string): Promise<{ dimension: number; metric: Metric }> {
    const cached = this.specs.get(collection);
    if (cached) return cached;
    let info: any;
    try {
      info = await this.http("GET", `/collections/${encodeURIComponent(this.name(collection))}`);
    } catch (e) {
      throw new Error(`Collection "${collection}" does not exist. Call createCollection() first.`);
    }
    const params = info?.config?.params?.vectors;
    const s = {
      dimension: Number(params?.size ?? 0),
      metric: QDRANT_TO_METRIC[String(params?.distance)] ?? "cosine",
    };
    this.specs.set(collection, s);
    return s;
  }

  async createCollection(spec: CollectionSpec): Promise<void> {
    if (!(spec.dimension > 0)) {
      throw new Error(`Collection "${spec.name}": dimension must be a positive integer.`);
    }
    const metric = spec.metric ?? "cosine";
    if (await this.hasCollection(spec.name)) {
      this.specs.set(spec.name, { dimension: spec.dimension, metric });
      return; // idempotent, like the other stores
    }
    await this.http("PUT", `/collections/${encodeURIComponent(this.name(spec.name))}`, {
      vectors: { size: spec.dimension, distance: METRIC_TO_QDRANT[metric] },
    });
    this.specs.set(spec.name, { dimension: spec.dimension, metric });
  }

  async dropCollection(name: string): Promise<void> {
    try {
      await this.http("DELETE", `/collections/${encodeURIComponent(this.name(name))}`);
    } catch {
      /* idempotent */
    }
    this.specs.delete(name);
  }

  async hasCollection(name: string): Promise<boolean> {
    try {
      await this.http("GET", `/collections/${encodeURIComponent(this.name(name))}`);
      return true;
    } catch {
      return false;
    }
  }

  async listCollections(): Promise<string[]> {
    const result = await this.http<{ collections: { name: string }[] }>("GET", "/collections");
    return (result.collections ?? [])
      .map((c) => c.name)
      .filter((n) => n.startsWith(this.prefix))
      .map((n) => n.slice(this.prefix.length))
      .sort();
  }

  async upsert(collection: string, records: VectorRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const s = await this.spec(collection);
    const points = records.map((r) => {
      assertDimension(r.vector, s.dimension, `upsert into "${collection}"`);
      const { qid, original } = toQdrantId(r.id);
      return {
        id: qid,
        vector: r.vector,
        payload: { ...(r.payload ?? {}), ...(original ? { [ORIGINAL_ID_KEY]: original } : {}) },
      };
    });
    await this.http("PUT", `/collections/${encodeURIComponent(this.name(collection))}/points?wait=true`, {
      points,
    });
    return records.length;
  }

  async delete(collection: string, ids: VectorId[]): Promise<number> {
    if (ids.length === 0) return 0;
    await this.spec(collection);
    // Qdrant doesn't report how many points a delete removed — count first.
    const existing = await this.get(collection, ids);
    if (existing.length === 0) return 0;
    await this.http("POST", `/collections/${encodeURIComponent(this.name(collection))}/points/delete?wait=true`, {
      points: ids.map((id) => toQdrantId(id).qid),
    });
    return existing.length;
  }

  async get(collection: string, ids: VectorId[]): Promise<VectorRecord[]> {
    if (ids.length === 0) return [];
    await this.spec(collection);
    const result = await this.http<any[]>(
      "POST",
      `/collections/${encodeURIComponent(this.name(collection))}/points`,
      { ids: ids.map((id) => toQdrantId(id).qid), with_payload: true, with_vector: true }
    );
    return (result ?? []).map((p) => {
      const { id, payload } = fromQdrantPoint(p);
      return { id, vector: p.vector as number[], payload };
    });
  }

  async count(collection: string, filter?: Filter): Promise<number> {
    await this.spec(collection);
    const result = await this.http<{ count: number }>(
      "POST",
      `/collections/${encodeURIComponent(this.name(collection))}/points/count`,
      { exact: true, ...(filter ? { filter: filterToQdrant(filter) } : {}) }
    );
    return Number(result.count ?? 0);
  }

  async query(collection: string, q: VectorQuery): Promise<VectorMatch[]> {
    const s = await this.spec(collection);
    assertDimension(q.vector, s.dimension, `query on "${collection}"`);
    if (q.metric && q.metric !== s.metric) {
      throw new Error(
        `Qdrant fixes the metric per collection ("${collection}" uses "${s.metric}"). ` +
          `Per-query metric override is not supported (capabilities.perQueryMetric = false).`
      );
    }
    const metric = s.metric;
    const includePayload = q.includePayload !== false;
    const includeVector = q.includeVector === true;

    // minScore is normalized (higher = better). For Euclid, Qdrant thresholds on
    // DISTANCE, so convert: s = 1/(1+d)  →  d = 1/s − 1.
    let scoreThreshold: number | undefined;
    if (q.minScore !== undefined) {
      scoreThreshold = metric === "euclidean" ? 1 / q.minScore - 1 : q.minScore;
    }

    const result = await this.http<any[]>(
      "POST",
      `/collections/${encodeURIComponent(this.name(collection))}/points/search`,
      {
        vector: q.vector,
        limit: Math.max(1, Math.floor(q.topK ?? 10)),
        with_payload: includePayload || true, // payload needed to restore original ids
        with_vector: includeVector,
        ...(scoreThreshold !== undefined ? { score_threshold: scoreThreshold } : {}),
        ...(q.filter ? { filter: filterToQdrant(q.filter) } : {}),
      }
    );

    return (result ?? []).map((p) => {
      const { id, payload } = fromQdrantPoint(p);
      const raw = Number(p.score);
      const score = metric === "euclidean" ? 1 / (1 + raw) : raw; // normalize: higher = closer
      return {
        id,
        score,
        ...(includeVector && p.vector ? { vector: p.vector as number[] } : {}),
        ...(includePayload ? { payload } : {}),
      };
    });
  }
}

// ── Portable Filter AST → Qdrant filter ───────────────────────────────────────

function filterToQdrant(filter: Filter): Record<string, unknown> {
  const f = filter as Record<string, unknown>;
  if (Array.isArray(f.and)) return { must: (f.and as Filter[]).map(filterToQdrant) };
  if (Array.isArray(f.or)) return { should: (f.or as Filter[]).map(filterToQdrant) };

  const must: unknown[] = [];
  const must_not: unknown[] = [];
  for (const field of Object.keys(f)) {
    conditionToQdrant(field, f[field] as FieldCondition, must, must_not);
  }
  const out: Record<string, unknown> = {};
  if (must.length > 0) out.must = must;
  if (must_not.length > 0) out.must_not = must_not;
  return out;
}

function conditionToQdrant(field: string, cond: FieldCondition, must: unknown[], must_not: unknown[]): void {
  if (cond === null || typeof cond !== "object") {
    must.push({ key: field, match: { value: cond } });
    return;
  }
  const c = cond as Exclude<FieldCondition, FilterValue>;
  if (c.eq !== undefined) must.push({ key: field, match: { value: c.eq } });
  if (c.ne !== undefined) must_not.push({ key: field, match: { value: c.ne } });
  if (c.in !== undefined) must.push({ key: field, match: { any: c.in } });
  if (c.nin !== undefined) must_not.push({ key: field, match: { any: c.nin } });

  const range: Record<string, number> = {};
  if (c.gt !== undefined) range.gt = c.gt;
  if (c.gte !== undefined) range.gte = c.gte;
  if (c.lt !== undefined) range.lt = c.lt;
  if (c.lte !== undefined) range.lte = c.lte;
  if (Object.keys(range).length > 0) must.push({ key: field, range });
}
