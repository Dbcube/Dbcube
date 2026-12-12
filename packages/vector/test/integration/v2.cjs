/**
 * V2 integration test — AUTO-EMBED + VECTOR-COLUMN SEARCH.
 *
 * The magic: you declare a `vector` column in your .table.cube with
 * `from: ["name"]`, and then:
 *   - db.table("products").insert([...])            → the embedding fills ITSELF
 *   - db.table("products").search("mouse gamer")    → returns your REAL ROWS
 *   - .where(...).search(...)                        → true hybrid on the real table
 *
 * The vector metadata is seeded here exactly as the schema-engine writes it into
 * config.db during `table:fresh` (verified separately from the Rust binary).
 * Runs through the real stack: query-builder → core → daemon → Rust engine →
 * Postgres + pgvector. Provider = keyless deterministic "mock".
 */
const { DbConfig } = require("@dbcube/core");
const DatabaseMod = require("@dbcube/query-builder");
const Database = DatabaseMod.Database ?? DatabaseMod.default ?? DatabaseMod;

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  // ── seed config.db exactly like the schema-engine does on table:fresh ──
  await DbConfig.connect();
  await DbConfig.query(`CREATE TABLE IF NOT EXISTS dbcube_vectors_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, table_ref TEXT NOT NULL, column TEXT NOT NULL,
    database_ref TEXT NOT NULL, dimension INTEGER NOT NULL, metric TEXT NOT NULL,
    index_type TEXT, embed_from TEXT, model TEXT, sync TEXT NOT NULL)`);
  await DbConfig.queryWithParameters(`DELETE FROM dbcube_vectors_config WHERE table_ref=?`, ["products"]);
  await DbConfig.queryWithParameters(
    `INSERT INTO dbcube_vectors_config (table_ref, column, database_ref, dimension, metric, index_type, embed_from, model, sync)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ["products", "embedding", "vectest", 64, "cosine", "hnsw", '["name"]', null, "auto"]
  );
  await DbConfig.disconnect();

  const db = new Database("vectest");

  // ── table with a vector column (DDL exactly as the schema-engine generates it) ──
  await db.raw(`DROP TABLE IF EXISTS products`);
  await db.raw(`CREATE EXTENSION IF NOT EXISTS vector`);
  await db.raw(`CREATE TABLE products (id SERIAL PRIMARY KEY, name VARCHAR(255) NOT NULL, price INT, uuid VARCHAR(36), embedding vector(64))`);
  await db.raw(`CREATE INDEX idx_products_embedding_hnsw ON products USING hnsw (embedding vector_cosine_ops)`);

  // ═══ 1) AUTO-EMBED: plain insert, NO embedding passed ═══
  const inserted = await db.table("products").insert([
    { name: "mouse gamer inalambrico rgb", price: 80 },
    { name: "teclado mecanico retroiluminado", price: 150 },
    { name: "silla ergonomica de oficina", price: 400 },
  ]);
  assert(inserted.length === 3, "insert returned 3 rows");

  const [{ n_null }] = await db.raw(`SELECT COUNT(*)::int AS n_null FROM products WHERE embedding IS NULL`);
  assert(Number(n_null) === 0, "AUTO-EMBED: every inserted row got its embedding filled automatically");
  const [{ dims }] = await db.raw(`SELECT vector_dims(embedding)::int AS dims FROM products LIMIT 1`);
  assert(Number(dims) === 64, `embedding has the declared dimension (${dims})`);

  // ═══ 2) COLUMN SEARCH: returns REAL ROWS, not chunks ═══
  const hits = await db.table("products").search("mouse gamer").topK(2).withScore().get();
  assert(hits.length === 2, "search().topK(2) returned 2 rows");
  assert(hits[0].name.includes("mouse"), `top hit is the right product: "${hits[0].name}"`);
  assert(hits[0].id != null && hits[0].price != null, "results are FULL relational rows (id + price present)");
  assert(typeof hits[0].score === "number" && hits[0].score >= hits[1].score, "withScore() returns ordered scores");

  const noScore = await db.table("products").search("mouse gamer").topK(1).get();
  assert(!("score" in noScore[0]), "without withScore() no score column is added");

  // ═══ 3) TRUE HYBRID: real SQL where + semantic order on the same table ═══
  const cheap = await db.table("products").where("price", "<", 200).search("silla comoda").topK(5).get();
  assert(cheap.length === 2 && cheap.every(r => r.price < 200), "hybrid where(price<200)+search() filters with REAL SQL");

  const inList = await db.table("products").where("price", "IN", [80, 400]).search("mouse").topK(5).get();
  assert(inList.length === 2, "hybrid supports IN");

  // ═══ 4) minScore + similarTo ═══
  const strict = await db.table("products").search("mouse gamer inalambrico rgb").minScore(0.99).get();
  assert(strict.length === 1 && strict[0].name.includes("mouse"), "minScore filters by normalized score");

  const target = hits[0].id;
  const sim = await db.table("products").similarTo(target).topK(2).get();
  assert(sim.length === 2 && !sim.some(r => r.id === target), "similarTo(id) returns neighbors, excluding itself");

  // ═══ 5) ADDITIVE GUARANTEE: table without a vector column is untouched ═══
  await db.raw(`DROP TABLE IF EXISTS plain_tbl`);
  await db.raw(`CREATE TABLE plain_tbl (id SERIAL PRIMARY KEY, name TEXT, uuid VARCHAR(36))`);
  await db.table("plain_tbl").insert([{ name: "classic" }]);
  const plain = await db.table("plain_tbl").where("name", "=", "classic").get();
  assert(plain.length === 1 && plain[0].name === "classic", "classic path on a non-vector table is unaffected");

  console.log("\nALL GREEN — declare a vector column and insert/search just work, on your real rows.");
  process.exit(0);
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
