/**
 * Additive AI/vector glue for the query builder (the Dbcube Data + AI ORM).
 *
 * DESIGN RULES (do not break):
 *  - 100% lazy: nothing in this module touches @dbcube/ai, @dbcube/vector or
 *    @dbcube/rag until a vector/AI method (.search/.answer/.add/...) is actually
 *    called on a table. Without that, the builder behaves byte-identically to
 *    the classic Dbcube.
 *  - The AI packages are OPTIONAL runtime deps, resolved with require() at call
 *    time. If missing, the error tells the user exactly what to install.
 *  - Configuration comes from the database's optional `ai` block in
 *    dbcube.config.js (embedding/agent providers, dimension, vector backend,
 *    chunking) with a global AI.configure() fallback for providers.
 */

export interface VecState {
    text?: string;
    vector?: number[];
    similarTo?: string | number;
    topK?: number;
    minScore?: number;
    metric?: 'cosine' | 'euclidean' | 'dotProduct';
    withScore?: boolean;
}

type AnyObj = Record<string, any>;

/** RagCollection cache — one per `${database}:${table}`. */
const ragCache = new Map<string, AnyObj>();
/** Shared in-memory stores (driver "memory") — one per database. */
const memStores = new Map<string, AnyObj>();

function requirePkg(name: string): AnyObj {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        return require(name);
    } catch {
        throw new Error(
            `The Dbcube AI layer is not installed (needed by .search()/.answer()/.add()/...).\n` +
            `Install it with:  npm install @dbcube/ai @dbcube/vector @dbcube/rag\n` +
            `These packages stay completely inert until you use an AI/vector method.`
        );
    }
}

/**
 * Resolve (and cache) the RagCollection behind `db.table(<table>)`.
 * `instance` is the Database (its `.raw` is the pgvector executor);
 * `engine` is the core QueryEngine (its public `setConfig` re-reads the
 * database's definition from dbcube.config.js, including the `ai` block).
 */
export function getRag(instance: AnyObj, engine: AnyObj, databaseName: string, tableName: string): AnyObj {
    const key = `${databaseName}:${tableName}`;
    const cached = ragCache.get(key);
    if (cached) return cached;

    const def: AnyObj = typeof engine?.setConfig === 'function' ? engine.setConfig(databaseName) ?? {} : {};
    const ai: AnyObj = def.ai ?? {};

    const { createProvider, AI } = requirePkg('@dbcube/ai');
    const vectorPkg = requirePkg('@dbcube/vector');
    const { createRagCollection } = requirePkg('@dbcube/rag');

    // Providers: per-database `ai.embedding`/`ai.agent` win; global AI.configure() is the fallback.
    const embedder = ai.embedding
        ? createProvider(ai.embedding)
        : AI.isConfigured()
            ? AI.provider()
            : null;
    if (!embedder) {
        throw new Error(
            `No embedding provider for database "${databaseName}". Add \`ai: { embedding: { provider, ... } }\` ` +
            `to its entry in dbcube.config.js, or call AI.configure({...}) once at startup.`
        );
    }
    const agent = ai.agent
        ? createProvider(ai.agent)
        : AI.isConfigured()
            ? AI.provider()
            : undefined;

    const dimension = Number(ai.dimension);
    if (!(dimension > 0)) {
        throw new Error(
            `Database "${databaseName}" needs \`ai.dimension\` in dbcube.config.js — the embedding size ` +
            `(e.g. 1536 for text-embedding-3-small, 768 for nomic-embed-text). It is locked per collection.`
        );
    }

    // Vector backend: explicit `ai.vector.driver` wins; a Postgres database gets pgvector
    // automatically (through THIS database's own raw() → daemon → pools).
    const vcfg: AnyObj = ai.vector ?? {};
    const driver: string | null =
        vcfg.driver ?? (def.type === 'postgres' || def.type === 'postgresql' ? 'pgvector' : null);

    let store: AnyObj;
    if (driver === 'pgvector') {
        store = new vectorPkg.PgVectorStore({ executor: instance, tablePrefix: vcfg.tablePrefix });
    } else if (driver === 'qdrant') {
        store = new vectorPkg.QdrantStore({
            url: vcfg.url,
            apiKey: vcfg.apiKey,
            collectionPrefix: vcfg.collectionPrefix,
        });
    } else if (driver === 'memory') {
        const existing = memStores.get(databaseName);
        store = existing ?? new vectorPkg.InMemoryVectorStore();
        memStores.set(databaseName, store);
    } else {
        throw new Error(
            `Database "${databaseName}" (type "${def.type}") has no vector backend. Postgres databases get ` +
            `pgvector automatically; for other engines set \`ai: { vector: { driver: "qdrant" | "memory", ... } }\`.`
        );
    }

    const rag = createRagCollection({
        store,
        collection: tableName,
        embedder,
        agent,
        dimension,
        metric: ai.metric,
        chunk: ai.chunk,
    });
    ragCache.set(key, rag);
    return rag;
}

/** Reset caches (tests / config reloads). */
export function resetAiCache(): void {
    ragCache.clear();
    memStores.clear();
    vecFieldsCache.clear();
    vecFieldsLoading.clear();
}

// ═══════════ VECTOR COLUMNS (.cube type:"vector") — auto-embed + column search ═══════════
// Modelo distinto al RAG (vec_<tabla>): aquí el vector es una COLUMNA de tu tabla
// real, y .search() devuelve tus filas completas (híbrido con .where()). La
// metadata la persiste el schema-engine en dbcube_vectors_config y la lee core.

const vecFieldsCache = new Map<string, Map<string, AnyObj>>();       // db -> (table -> field)
const vecFieldsLoading = new Map<string, Promise<Map<string, AnyObj>>>();

async function loadVectorFields(databaseName: string): Promise<Map<string, AnyObj>> {
    const core = requireCore();
    const rows: AnyObj[] = await core.VectorFieldProcessor.getVectorFields(databaseName);
    const m = new Map<string, AnyObj>();
    for (const r of rows) {
        if (!m.has(r.table_ref)) m.set(r.table_ref, r); // una columna vectorial por tabla (la primera)
    }
    return m;
}

function requireCore(): AnyObj {
    // @dbcube/core es dependencia dura del query-builder (no opcional).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('@dbcube/core');
}

/** Metadata de la columna vectorial de una tabla (o null). Cacheado por base. */
export async function getVectorFieldForTable(databaseName: string, tableName: string): Promise<AnyObj | null> {
    let m = vecFieldsCache.get(databaseName);
    if (!m) {
        let p = vecFieldsLoading.get(databaseName);
        if (!p) {
            p = loadVectorFields(databaseName).catch(() => new Map<string, AnyObj>());
            vecFieldsLoading.set(databaseName, p);
        }
        m = await p;
        vecFieldsCache.set(databaseName, m);
        vecFieldsLoading.delete(databaseName);
    }
    return m.get(tableName) ?? null;
}

/** Resuelve SOLO el embedder (para auto-embed); no construye un RagCollection. */
function resolveEmbedder(engine: AnyObj, databaseName: string): AnyObj {
    const def: AnyObj = typeof engine?.setConfig === 'function' ? engine.setConfig(databaseName) ?? {} : {};
    const ai: AnyObj = def.ai ?? {};
    const { createProvider, AI } = requirePkg('@dbcube/ai');
    const embedder = ai.embedding
        ? createProvider(ai.embedding)
        : AI.isConfigured() ? AI.provider() : null;
    if (!embedder) {
        throw new Error(
            `No embedding provider for database "${databaseName}". Add \`ai: { embedding: {...} }\` to ` +
            `its dbcube.config.js entry, or call AI.configure({...}) once at startup.`
        );
    }
    if (!embedder.capabilities?.embed) {
        throw new Error(`Provider "${embedder.name}" cannot embed. Use OpenAI or Ollama for embeddings.`);
    }
    return embedder;
}

// ── Extracción de texto multi-formato para .import() ─────────────────────────
// txt/md/html nativo; pdf/docx vía libs OPCIONALES (lazy require con mensaje
// claro si faltan). PDF/DOCX pesado será una acción del engine Rust en el
// futuro; esto es el camino JS que funciona hoy.

const IMPORT_EXTS = ['.txt', '.md', '.markdown', '.text', '.html', '.htm', '.pdf', '.docx', '.csv'];

export function isImportable(filePath: string): boolean {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path');
    return IMPORT_EXTS.includes(path.extname(filePath).toLowerCase());
}

export async function extractTextFromFile(filePath: string): Promise<string> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs'); const path = require('path');
    const ext = path.extname(filePath).toLowerCase();
    if (['.txt', '.md', '.markdown', '.text', '.csv'].includes(ext)) {
        return fs.readFileSync(filePath, 'utf8');
    }
    if (['.html', '.htm'].includes(ext)) {
        return fs.readFileSync(filePath, 'utf8').replace(/<[^>]+>/g, ' ');
    }
    if (ext === '.pdf') {
        let pdfLib: any;
        try { pdfLib = require('pdf-parse'); }
        catch { throw new Error(`Importing PDF needs the optional 'pdf-parse' package:  npm install pdf-parse`); }
        const buf = fs.readFileSync(filePath);
        if (typeof pdfLib === 'function') {                 // pdf-parse v1 (function)
            const data = await pdfLib(buf);
            return String(data.text || '');
        }
        if (pdfLib && pdfLib.PDFParse) {                    // pdf-parse v2 (PDFParse class)
            const parser = new pdfLib.PDFParse({ data: new Uint8Array(buf) });
            const res = await parser.getText();
            try { await parser.destroy(); } catch { /* ignore */ }
            return String(res.text || '');
        }
        throw new Error(`Unsupported pdf-parse version (expected a function or a PDFParse class).`);
    }
    if (ext === '.docx') {
        let mammoth: any;
        try { mammoth = require('mammoth'); }
        catch { throw new Error(`Importing DOCX needs the optional 'mammoth' package:  npm install mammoth`); }
        const { value } = await mammoth.extractRawText({ path: filePath });
        return String(value || '');
    }
    throw new Error(`Unsupported file type "${ext || filePath}" for .import(). Supported: ${IMPORT_EXTS.join(', ')}.`);
}

/** Embebe el texto de una consulta con el embedder configurado (modo columna). */
export async function embedQueryText(engine: AnyObj, databaseName: string, text: string): Promise<number[]> {
    const embedder = resolveEmbedder(engine, databaseName);
    const [v] = await embedder.embed([text]);
    return v;
}

/** pgvector text literal "[0.1,0.2,...]" */
function vectorLiteral(v: number[]): string {
    return `[${v.join(',')}]`;
}

const DISTANCE_OP: Record<string, string> = { cosine: '<=>', euclidean: '<->', dotProduct: '<#>' };

/** Score normalizado (mayor = más similar) por métrica, sobre la columna. */
function scoreExpr(metric: string, quotedCol: string, vecPlaceholder: string): string {
    switch (metric) {
        case 'euclidean': return `1 / (1 + (${quotedCol} <-> ${vecPlaceholder}::text::vector))`;
        case 'dotProduct': return `-(${quotedCol} <#> ${vecPlaceholder}::text::vector)`;
        default: return `1 - (${quotedCol} <=> ${vecPlaceholder}::text::vector)`; // cosine
    }
}

/** Acumulador de placeholders $n para pg. */
class PgParams {
    readonly values: unknown[] = [];
    add(v: unknown): string { this.values.push(v); return `$${this.values.length}`; }
}

const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
function q(ident: string): string {
    if (!SAFE_IDENT.test(ident)) throw new Error(`Unsafe identifier "${ident}".`);
    return `"${ident}"`;
}

/** where() clásico → SQL real sobre la tabla (para híbrida en column-search). */
function whereToSql(where: AnyObj[] | undefined, params: PgParams): string {
    if (!where || where.length === 0) return '';
    const parts: string[] = [];
    for (const c of where) {
        if (c.isGroup || (c.type && c.type !== 'AND')) {
            throw new Error('Vector column search supports flat AND where-conditions (=, !=, <>, >, >=, <, <=, IN, LIKE, ILIKE).');
        }
        const col = q(String(c.column));
        const op = String(c.operator).toUpperCase();
        if (op === 'IN') {
            const arr = Array.isArray(c.value) ? c.value : [c.value];
            const list = arr.map((v: unknown) => params.add(v)).join(', ');
            parts.push(`${col} IN (${list})`);
        } else if (['=', '!=', '<>', '>', '>=', '<', '<=', 'LIKE', 'ILIKE'].includes(op)) {
            parts.push(`${col} ${op} ${params.add(c.value)}`);
        } else {
            throw new Error(`Vector column search does not support the "${c.operator}" operator yet.`);
        }
    }
    return parts.join(' AND ');
}

export interface ColumnSearchOpts {
    topK?: number;
    minScore?: number;
    metric?: string;
    withScore?: boolean;
    where?: AnyObj[];
    excludeId?: string | number;
    pk?: string;
}

/** KNN sobre la COLUMNA vectorial de la tabla → filas reales completas. */
export async function columnVectorSearch(
    instance: AnyObj,
    field: AnyObj,
    queryVec: number[],
    opts: ColumnSearchOpts,
): Promise<AnyObj[]> {
    const params = new PgParams();
    const table = q(String(field.table_ref));
    const col = q(String(field.column));
    const metric = opts.metric ?? field.metric ?? 'cosine';
    const vecP = params.add(vectorLiteral(queryVec));
    const score = scoreExpr(metric, col, vecP);

    const conds: string[] = [];
    const whereSql = whereToSql(opts.where, params);
    if (whereSql) conds.push(whereSql);
    if (opts.minScore != null) conds.push(`${score} >= ${params.add(opts.minScore)}::float8`);
    if (opts.excludeId != null) {
        const pk = opts.pk ?? 'id';
        conds.push(`${q(pk)} <> ${params.add(opts.excludeId)}`);
    }
    const whereClause = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
    const scoreCol = opts.withScore ? `, ${score} AS score` : '';
    const topK = Math.max(1, Math.floor(opts.topK ?? 10));

    const sql =
        `SELECT ${table}.*${scoreCol} FROM ${table}${whereClause} ` +
        `ORDER BY ${col} ${DISTANCE_OP[metric]} ${vecP}::text::vector LIMIT ${topK}`;
    return instance.raw(sql, params.values);
}

/** Auto-embed tras un insert: embebe `from` de cada fila y setea la columna vector. */
export async function autoEmbedInserted(
    instance: AnyObj,
    engine: AnyObj,
    databaseName: string,
    field: AnyObj,
    rows: AnyObj[],
): Promise<void> {
    if (!Array.isArray(rows) || rows.length === 0) return;
    const from: string[] = field.embed_from ?? [];
    if (from.length === 0) return; // sin `from` no hay qué auto-embeber

    const embedder = resolveEmbedder(engine, databaseName);
    const texts = rows.map((r) => from.map((c) => (r[c] ?? '')).join('\n'));
    const vectors: number[][] = await embedder.embed(texts);

    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const [pkCol, pkVal] = r.id != null ? ['id', r.id] : r.uuid != null ? ['uuid', r.uuid] : [null, null];
        if (!pkCol) {
            throw new Error(`Auto-embed needs an "id" or "uuid" on inserted rows of "${field.table_ref}" to set the vector.`);
        }
        await instance.raw(
            `UPDATE ${q(String(field.table_ref))} SET ${q(String(field.column))} = $1::text::vector WHERE ${q(pkCol)} = $2`,
            [vectorLiteral(vectors[i]), pkVal],
        );
    }
}

/** Ids afectados por un `where` — se capturan ANTES de un update, porque el
 *  propio update puede cambiar las columnas del where. */
export async function captureAffectedIds(
    instance: AnyObj,
    field: AnyObj,
    where: AnyObj[] | undefined,
    pk = 'id',
): Promise<unknown[]> {
    const params = new PgParams();
    const whereSql = whereToSql(where, params);
    const clause = whereSql ? ` WHERE ${whereSql}` : '';
    const rows: AnyObj[] = await instance.raw(
        `SELECT ${q(pk)} AS __id FROM ${q(String(field.table_ref))}${clause}`,
        params.values,
    );
    return rows.map((r) => r.__id);
}

/** Re-embebe por id: relee las columnas `from` actuales y reescribe el vector.
 *  Base del auto-embed en update y de reEmbed()/backfill. */
export async function autoEmbedByIds(
    instance: AnyObj,
    engine: AnyObj,
    databaseName: string,
    field: AnyObj,
    ids: unknown[],
    pk = 'id',
): Promise<number> {
    const from: string[] = field.embed_from ?? [];
    if (ids.length === 0 || from.length === 0) return 0;

    const params = new PgParams();
    const idList = ids.map((i) => params.add(i)).join(', ');
    const cols = from.map((c) => q(c)).join(', ');
    const rows: AnyObj[] = await instance.raw(
        `SELECT ${q(pk)} AS __id, ${cols} FROM ${q(String(field.table_ref))} WHERE ${q(pk)} IN (${idList})`,
        params.values,
    );
    if (rows.length === 0) return 0;

    const embedder = resolveEmbedder(engine, databaseName);
    const texts = rows.map((r) => from.map((c) => (r[c] ?? '')).join('\n'));
    const vectors: number[][] = await embedder.embed(texts);

    for (let i = 0; i < rows.length; i++) {
        await instance.raw(
            `UPDATE ${q(String(field.table_ref))} SET ${q(String(field.column))} = $1::text::vector WHERE ${q(pk)} = $2`,
            [vectorLiteral(vectors[i]), rows[i].__id],
        );
    }
    return rows.length;
}

/** Backfill / re-embed masivo (opcionalmente acotado por un `where`). */
export async function reEmbedRows(
    instance: AnyObj,
    engine: AnyObj,
    databaseName: string,
    field: AnyObj,
    where: AnyObj[] | undefined,
    pk = 'id',
): Promise<number> {
    const ids = await captureAffectedIds(instance, field, where, pk);
    return autoEmbedByIds(instance, engine, databaseName, field, ids, pk);
}

/**
 * Translate the builder's classic `.where()` conditions into the portable
 * vector Filter AST → this is what makes HYBRID queries work:
 *     db.table("products").where("price", "<", 100).search("gaming mouse")
 * Supported: flat AND conditions with =, !=, <>, >, >=, <, <=, IN.
 */
export function whereToFilter(where: AnyObj[] | undefined): AnyObj | undefined {
    if (!where || where.length === 0) return undefined;
    const filter: AnyObj = {};
    for (const c of where) {
        if (c.isGroup || (c.type && c.type !== 'AND')) {
            throw new Error(
                `Hybrid search supports simple AND where-conditions for now ` +
                `(=, !=, <>, >, >=, <, <=, IN). Found ${c.isGroup ? 'a group' : `type "${c.type}"`}.`
            );
        }
        const col = String(c.column);
        const merge = (cond: AnyObj) => {
            filter[col] = { ...(typeof filter[col] === 'object' && filter[col] !== null ? filter[col] : {}), ...cond };
        };
        switch (String(c.operator).toUpperCase()) {
            case '=': filter[col] = c.value; break;
            case '!=':
            case '<>': merge({ ne: c.value }); break;
            case '>': merge({ gt: c.value }); break;
            case '>=': merge({ gte: c.value }); break;
            case '<': merge({ lt: c.value }); break;
            case '<=': merge({ lte: c.value }); break;
            case 'IN': merge({ in: c.value }); break;
            default:
                throw new Error(
                    `Hybrid search does not support the "${c.operator}" operator yet ` +
                    `(supported: =, !=, <>, >, >=, <, <=, IN).`
                );
        }
    }
    return filter;
}
