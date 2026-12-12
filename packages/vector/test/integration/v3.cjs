/**
 * V3 integration test — auto-embed on UPDATE + .reEmbed() backfill.
 * Runs on the same seeded products table as V2 (real stack + pgvector, mock provider).
 */
const { DbConfig } = require("@dbcube/core");
const DatabaseMod = require("@dbcube/query-builder");
const Database = DatabaseMod.Database ?? DatabaseMod.default ?? DatabaseMod;

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  // seed vector config (same as V2)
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
  await db.raw(`DROP TABLE IF EXISTS products`);
  await db.raw(`CREATE EXTENSION IF NOT EXISTS vector`);
  await db.raw(`CREATE TABLE products (id SERIAL PRIMARY KEY, name VARCHAR(255) NOT NULL, price INT, uuid VARCHAR(36), embedding vector(64))`);
  await db.raw(`CREATE INDEX idx_products_embedding_hnsw ON products USING hnsw (embedding vector_cosine_ops)`);

  await db.table("products").insert([
    { name: "mouse gamer inalambrico", price: 80 },
    { name: "teclado mecanico", price: 150 },
  ]);

  // capture embedding of row 1 before update
  const [{ emb: before }] = await db.raw(`SELECT embedding::text AS emb FROM products WHERE id=1`);

  // ═══ 1) UPDATE touching a `from` column → re-embeds automatically ═══
  await db.table("products").where("id", "=", 1).update({ name: "auriculares bluetooth con cancelacion de ruido" });
  const [{ emb: after }] = await db.raw(`SELECT embedding::text AS emb FROM products WHERE id=1`);
  assert(before !== after, "UPDATE of a `from` column re-embedded the row automatically");

  // search should now find it under the NEW name
  const hits = await db.table("products").search("auriculares con cancelacion de ruido").topK(1).get();
  assert(hits[0].id === 1 && hits[0].name.includes("auriculares"), "search reflects the re-embedded content");

  // ═══ 2) UPDATE NOT touching a `from` column → embedding unchanged (no waste) ═══
  await db.table("products").where("id", "=", 1).update({ price: 999 });
  const [{ emb: afterPrice }] = await db.raw(`SELECT embedding::text AS emb FROM products WHERE id=1`);
  assert(afterPrice === after, "UPDATE of a non-`from` column does NOT re-embed (no wasted calls)");

  // ═══ 3) .reEmbed() backfill: null out vectors, then rebuild them ═══
  await db.raw(`UPDATE products SET embedding = NULL`);
  const [{ n_null_before }] = await db.raw(`SELECT COUNT(*)::int AS n_null_before FROM products WHERE embedding IS NULL`);
  assert(Number(n_null_before) === 2, "vectors nulled out (simulating a freshly added column with data)");

  const count = await db.table("products").reEmbed();
  assert(count === 2, `.reEmbed() backfilled ${count} rows`);
  const [{ n_null_after }] = await db.raw(`SELECT COUNT(*)::int AS n_null_after FROM products WHERE embedding IS NULL`);
  assert(Number(n_null_after) === 0, ".reEmbed() filled every embedding");

  // ═══ 4) scoped .reEmbed() with where ═══
  await db.raw(`UPDATE products SET embedding = NULL`);
  const scoped = await db.table("products").where("id", "=", 2).reEmbed();
  assert(scoped === 1, ".reEmbed() honors .where() scoping (only 1 row)");
  const [{ still_null }] = await db.raw(`SELECT COUNT(*)::int AS still_null FROM products WHERE embedding IS NULL`);
  assert(Number(still_null) === 1, "scoped reEmbed left the other row untouched");

  console.log("\nALL GREEN — update auto-embed + .reEmbed() backfill work end-to-end.");
  process.exit(0);
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
