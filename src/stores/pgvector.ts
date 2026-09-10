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

/**
 * Minimal SQL executor contract — intentionally IDENTICAL to Dbcube's
 * `db.raw(sql, params)` so a `Database` instance from `@dbcube/query-builder`
 * plugs in directly (reusing the daemon, pools and sessionIdleTimeoutMs).
 * Any `(sql, params) => rows` function works too.
 */
export interface SqlExecutor {
  raw<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<R[]>;
}

export interface PgVectorStoreOptions {
  /** Executor — e.g. `dbcube.database("app")` (its `.raw` is used). */
  executor: SqlExecutor;
  /** Prefix for collection tables (default "vec_"). */
  tablePrefix?: string;
  /** Meta table name (default "dbcube_vector_collections"). */
  metaTable?: string;
  /** Create an HNSW index per collection (default true). */
  index?: boolean;
}

/** Positional-parameter accumulator ($1, $2, ...). */
class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertIdent(name: string, what: string): void {
  if (!IDENT.test(name)) {
    throw new Error(`${what} "${name}" must match ${IDENT} (letters, digits, underscore).`);
  }
}

/** pgvector text literal: "[0.1,0.2,...]" (also valid JSON — parse with JSON.parse). */
function vecLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}

const DISTANCE_OP: Record<Metric, string> = {
  cosine: "<=>",
  euclidean: "<->",
  dotProduct: "<#>",
};

const INDEX_OPCLASS: Record<Metric, string> = {
  cosine: "vector_cosine_ops",
  euclidean: "vector_l2_ops",
  dotProduct: "vector_ip_ops",
};

/** Normalized score expression (higher = more similar) per metric. */
function scoreExpr(metric: Metric, vecPlaceholder: string): string {
  const op = DISTANCE_OP[metric];
  switch (metric) {
    case "cosine":
      return `1 - (embedding ${op} ${vecPlaceholder}::text::vector)`;
    case "euclidean":
      return `1 / (1 + (embedding ${op} ${vecPlaceholder}::text::vector))`;
    case "dotProduct":
      return `-(embedding ${op} ${vecPlaceholder}::text::vector)`;
  }
}

/**
 * Postgres + pgvector backend for the Dbcube `VectorStore` contract.
 *
 * Runs 100% through raw SQL (`$n` params, everything exchanged as text casts:
 * `$n::text::vector`, `$n::text::jsonb`, outputs `::text`) so it works through
 * the EXISTING Dbcube engine with ZERO Rust changes — reusing the daemon, the
 * connection pools and `sessionIdleTimeoutMs`.
 *
 * Layout per collection `<prefix><name>`:
 *   id TEXT PRIMARY KEY · embedding vector(dim) NOT NULL · payload JSONB
 * plus one meta table persisting `{dimension, metric}` (the dimension lock
 * survives restarts — something the in-memory store can't do).
 */
export class PgVectorStore implements VectorStore {
  readonly driver = "pgvector";
  readonly capabilities: VectorStoreCapabilities = {
    metrics: ["cosine", "euclidean", "dotProduct"],
    perQueryMetric: true,
    filtering: true,
    hybrid: false,
    namedVectors: false,
    deleteByFilter: false,
    serverSide: true,
  };

  private readonly db: SqlExecutor;
  private readonly prefix: string;
  private readonly meta: string;
  private readonly withIndex: boolean;
  private metaReady = false;
  private specs = new Map<string, { dimension: number; metric: Metric }>();

  constructor(opts: PgVectorStoreOptions) {
    this.db = opts.executor;
    this.prefix = opts.tablePrefix ?? "vec_";
    this.meta = opts.metaTable ?? "dbcube_vector_collections";
    this.withIndex = opts.index !== false;
    assertIdent(this.meta, "metaTable");
    if (this.prefix && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(this.prefix)) {
      throw new Error(`tablePrefix "${this.prefix}" must be letters/digits/underscore.`);
    }
  }

  private table(collection: string): string {
    assertIdent(collection, "collection");
    return `"${this.prefix}${collection}"`;
  }

  private async ensureMeta(): Promise<void> {
    if (this.metaReady) return;
    await this.db.raw(`CREATE EXTENSION IF NOT EXISTS vector`);
    await this.db.raw(
      `CREATE TABLE IF NOT EXISTS "${this.meta}" (` +
        `name TEXT PRIMARY KEY, dimension INT NOT NULL, metric TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`
    );
    this.metaReady = true;
  }

  /** Load (and cache) a collection's locked {dimension, metric} from the meta table. */
  private async spec(collection: string): Promise<{ dimension: number; metric: Metric }> {
    const cached = this.specs.get(collection);
    if (cached) return cached;
    await this.ensureMeta();
    const rows = await this.db.raw<{ dimension: number; metric: string }>(
      `SELECT dimension, metric FROM "${this.meta}" WHERE name = $1::text`,
      [collection]
    );
    if (rows.length === 0) {
      throw new Error(`Collection "${collection}" does not exist. Call createCollection() first.`);
    }
    const s = { dimension: Number(rows[0]!.dimension), metric: rows[0]!.metric as Metric };
    this.specs.set(collection, s);
    return s;
  }

  async createCollection(spec: CollectionSpec): Promise<void> {
    assertIdent(spec.name, "collection");
    if (!(spec.dimension > 0)) {
      throw new Error(`Collection "${spec.name}": dimension must be a positive integer.`);
    }
    await this.ensureMeta();
    const metric = spec.metric ?? "cosine";
    const t = this.table(spec.name);

    await this.db.raw(
      `INSERT INTO "${this.meta}" (name, dimension, metric) VALUES ($1::text, $2::int, $3::text) ` +
        `ON CONFLICT (name) DO NOTHING`,
      [spec.name, spec.dimension, metric]
    );
    await this.db.raw(
      `CREATE TABLE IF NOT EXISTS ${t} (` +
        `id TEXT PRIMARY KEY, embedding vector(${spec.dimension}) NOT NULL, payload JSONB)`
    );
    if (this.withIndex) {
      await this.db.raw(
        `CREATE INDEX IF NOT EXISTS "idx_${this.prefix}${spec.name}_hnsw" ` +
          `ON ${t} USING hnsw (embedding ${INDEX_OPCLASS[metric]})`
      );
    }
    this.specs.set(spec.name, { dimension: spec.dimension, metric });
  }

  async dropCollection(name: string): Promise<void> {
    await this.ensureMeta();
    await this.db.raw(`DROP TABLE IF EXISTS ${this.table(name)}`);
    await this.db.raw(`DELETE FROM "${this.meta}" WHERE name = $1::text`, [name]);
    this.specs.delete(name);
  }

  async hasCollection(name: string): Promise<boolean> {
    assertIdent(name, "collection");
    await this.ensureMeta();
    const rows = await this.db.raw(`SELECT 1 AS ok FROM "${this.meta}" WHERE name = $1::text`, [name]);
    return rows.length > 0;
  }

  async listCollections(): Promise<string[]> {
    await this.ensureMeta();
    const rows = await this.db.raw<{ name: string }>(`SELECT name FROM "${this.meta}" ORDER BY name`);
    return rows.map((r) => r.name);
  }

  async upsert(collection: string, records: VectorRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const s = await this.spec(collection);
    const p = new Params();
    const tuples: string[] = [];
    for (const r of records) {
      assertDimension(r.vector, s.dimension, `upsert into "${collection}"`);
      const id = p.add(String(r.id));
      const vec = p.add(vecLiteral(r.vector));
      const payload = p.add(JSON.stringify(r.payload ?? {}));
      tuples.push(`(${id}::text, ${vec}::text::vector, ${payload}::text::jsonb)`);
    }
    await this.db.raw(
      `INSERT INTO ${this.table(collection)} (id, embedding, payload) VALUES ${tuples.join(", ")} ` +
        `ON CONFLICT (id) DO UPDATE SET embedding = EXCLUDED.embedding, payload = EXCLUDED.payload`,
      p.values
    );
    return records.length;
  }

  async delete(collection: string, ids: VectorId[]): Promise<number> {
    if (ids.length === 0) return 0;
    await this.spec(collection);
    const p = new Params();
    const list = ids.map((id) => `${p.add(String(id))}::text`).join(", ");
    const rows = await this.db.raw<{ affectedRows?: number }>(
      `DELETE FROM ${this.table(collection)} WHERE id IN (${list})`,
      p.values
    );
    return Number(rows[0]?.affectedRows ?? 0);
  }

  async get(collection: string, ids: VectorId[]): Promise<VectorRecord[]> {
    if (ids.length === 0) return [];
    await this.spec(collection);
    const p = new Params();
    const list = ids.map((id) => `${p.add(String(id))}::text`).join(", ");
    const rows = await this.db.raw<{ id: string; embedding: string; payload: string | null }>(
      `SELECT id, embedding::text AS embedding, payload::text AS payload ` +
        `FROM ${this.table(collection)} WHERE id IN (${list})`,
      p.values
    );
    return rows.map((r) => ({
      id: r.id,
      vector: JSON.parse(r.embedding) as number[],
      payload: r.payload ? (JSON.parse(r.payload) as Record<string, unknown>) : undefined,
    }));
  }

  async count(collection: string, filter?: Filter): Promise<number> {
    await this.spec(collection);
    const p = new Params();
    const where = filter ? ` WHERE ${filterToSql(filter, p)}` : "";
    const rows = await this.db.raw<{ n: number | string }>(
      `SELECT COUNT(*)::int AS n FROM ${this.table(collection)}${where}`,
      p.values
    );
    return Number(rows[0]?.n ?? 0);
  }

  async query(collection: string, q: VectorQuery): Promise<VectorMatch[]> {
    const s = await this.spec(collection);
    assertDimension(q.vector, s.dimension, `query on "${collection}"`);
    const metric = q.metric ?? s.metric;
    const topK = q.topK ?? 10;
    const includePayload = q.includePayload !== false;
    const includeVector = q.includeVector === true;

    const p = new Params();
    const vec = p.add(vecLiteral(q.vector));
    const score = scoreExpr(metric, vec);

    const conditions: string[] = [];
    if (q.filter) conditions.push(filterToSql(q.filter, p));
    if (q.minScore !== undefined) conditions.push(`${score} >= ${p.add(q.minScore)}::float8`);
    const where = conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";

    const cols = [
      `id`,
      `${score} AS score`,
      ...(includePayload ? [`payload::text AS payload`] : []),
      ...(includeVector ? [`embedding::text AS embedding`] : []),
    ];

    const rows = await this.db.raw<{ id: string; score: number | string; payload?: string | null; embedding?: string }>(
      `SELECT ${cols.join(", ")} FROM ${this.table(collection)}${where} ` +
        `ORDER BY embedding ${DISTANCE_OP[metric]} ${vec}::text::vector LIMIT ${Math.max(1, Math.floor(topK))}`,
      p.values
    );

    return rows.map((r) => ({
      id: r.id,
      score: Number(r.score),
      ...(includeVector && r.embedding ? { vector: JSON.parse(r.embedding) as number[] } : {}),
      ...(includePayload ? { payload: r.payload ? (JSON.parse(r.payload) as Record<string, unknown>) : undefined } : {}),
    }));
  }
}

// ── Portable Filter AST → SQL over the JSONB payload ─────────────────────────

function filterToSql(filter: Filter, p: Params): string {
  const f = filter as Record<string, unknown>;
  if (Array.isArray(f.and)) {
    const parts = (f.and as Filter[]).map((sub) => filterToSql(sub, p));
    return `(${parts.join(" AND ")})`;
  }
  if (Array.isArray(f.or)) {
    const parts = (f.or as Filter[]).map((sub) => filterToSql(sub, p));
    return `(${parts.join(" OR ")})`;
  }
  const parts: string[] = [];
  for (const field of Object.keys(f)) {
    assertIdent(field, "filter field");
    parts.push(conditionToSql(field, f[field] as FieldCondition, p));
  }
  return parts.length > 0 ? `(${parts.join(" AND ")})` : "TRUE";
}

function conditionToSql(field: string, cond: FieldCondition, p: Params): string {
  const text = `payload->>'${field}'`;
  const num = `(payload->>'${field}')::numeric`;

  // Bare value → equality.
  if (cond === null) return `${text} IS NULL`;
  if (typeof cond !== "object") return eqSql(field, cond, p);

  const c = cond as Exclude<FieldCondition, FilterValue>;
  const parts: string[] = [];

  if (c.eq !== undefined) parts.push(c.eq === null ? `${text} IS NULL` : eqSql(field, c.eq, p));
  if (c.ne !== undefined) parts.push(c.ne === null ? `${text} IS NOT NULL` : `NOT ${eqSql(field, c.ne, p)}`);
  if (c.in !== undefined) parts.push(listSql(field, c.in, p, "IN"));
  if (c.nin !== undefined) parts.push(`NOT ${listSql(field, c.nin, p, "IN")}`);
  if (c.gt !== undefined) parts.push(`${num} > ${p.add(c.gt)}::numeric`);
  if (c.gte !== undefined) parts.push(`${num} >= ${p.add(c.gte)}::numeric`);
  if (c.lt !== undefined) parts.push(`${num} < ${p.add(c.lt)}::numeric`);
  if (c.lte !== undefined) parts.push(`${num} <= ${p.add(c.lte)}::numeric`);

  return parts.length > 0 ? `(${parts.join(" AND ")})` : "TRUE";
}

function eqSql(field: string, value: FilterValue, p: Params): string {
  if (typeof value === "number") {
    return `(payload->>'${field}')::numeric = ${p.add(value)}::numeric`;
  }
  // strings and booleans compare against the JSONB text form ("true"/"false")
  return `payload->>'${field}' = ${p.add(typeof value === "boolean" ? String(value) : value)}::text`;
}

function listSql(field: string, values: FilterValue[], p: Params, op: "IN"): string {
  if (values.length === 0) return "FALSE";
  const allNumbers = values.every((v) => typeof v === "number");
  if (allNumbers) {
    const list = values.map((v) => `${p.add(v)}::numeric`).join(", ");
    return `(payload->>'${field}')::numeric ${op} (${list})`;
  }
  const list = values
    .map((v) => `${p.add(typeof v === "boolean" ? String(v) : v === null ? "null" : v)}::text`)
    .join(", ");
  return `payload->>'${field}' ${op} (${list})`;
}
