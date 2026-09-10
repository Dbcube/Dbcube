/**
 * PgVectorStore integration test — the ORACLE check.
 *
 * Runs the same behavioral suite that validates the in-memory reference store,
 * but against a REAL Postgres+pgvector, executed through the REAL Dbcube stack:
 *   PgVectorStore → db.raw() → @dbcube/core → TCP daemon → Rust engine
 *   (tokio-postgres) → Postgres 16 + pgvector.
 * Zero Rust changes — everything travels as text casts over the existing raw path.
 */
const DatabaseMod = require("@dbcube/query-builder");
const Database = DatabaseMod.default ?? DatabaseMod;
const { PgVectorStore } = require("../../dist/index.cjs");

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  const db = new Database("vectest");
  const store = new PgVectorStore({ executor: db });

  // clean slate (idempotent re-runs)
  try { await store.dropCollection("docs"); } catch { /* first run */ }

  // 1) create collection (extension + meta + table + HNSW index)
  await store.createCollection({ name: "docs", dimension: 3, metric: "cosine" });
  assert(await store.hasCollection("docs"), "createCollection + hasCollection");
  assert((await store.listCollections()).includes("docs"), "listCollections");

  // 2) upsert with payloads
  const n = await store.upsert("docs", [
    { id: 1, vector: [1, 0, 0], payload: { lang: "es", price: 50 } },
    { id: 2, vector: [0, 1, 0], payload: { lang: "en", price: 150 } },
    { id: 3, vector: [0.9, 0.1, 0], payload: { lang: "es", price: 80 } },
  ]);
  assert(n === 3, "upsert stored 3 records");

  // 3) KNN order — must match the in-memory oracle: 1 (1.000) then 3 (~0.994)
  const top = await store.query("docs", { vector: [1, 0, 0], topK: 2 });
  assert(String(top[0].id) === "1" && String(top[1].id) === "3", `KNN order: ${top.map(m => m.id).join(" > ")}`);
  assert(top[0].score > 0.999 && top[1].score > 0.99 && top[1].score < 1, `scores normalized (${top.map(m => m.score.toFixed(3)).join(", ")})`);

  // 4) minScore
  const strict = await store.query("docs", { vector: [1, 0, 0], minScore: 0.95 });
  assert(strict.length === 2, "minScore >= 0.95 keeps exactly ids 1,3");

  // 5) filters (equality + range) translated to SQL over JSONB
  const es = await store.query("docs", { vector: [1, 0, 0], filter: { lang: "es" } });
  assert(es.length === 2 && es.every(m => m.payload.lang === "es"), "filter lang=es");
  const cheap = await store.query("docs", { vector: [1, 0, 0], filter: { price: { lt: 100 } } });
  assert(cheap.length === 2 && cheap.every(m => m.payload.price < 100), "filter price<100");
  const or = await store.query("docs", { vector: [1, 0, 0], filter: { or: [{ lang: "en" }, { price: { lt: 60 } }] } });
  assert(or.length === 2, "filter or(lang=en, price<60)");

  // 6) count with filter
  assert((await store.count("docs", { lang: "es" })) === 2, "count lang=es = 2");

  // 7) dimension lock
  let threw = false;
  try { await store.upsert("docs", [{ id: 9, vector: [1, 2] }]); } catch { threw = true; }
  assert(threw, "dimension lock throws on mismatch");

  // 8) get roundtrip (vector comes back parseable)
  const got = await store.get("docs", [1]);
  assert(got.length === 1 && got[0].vector.length === 3 && got[0].payload.lang === "es", "get() roundtrips vector + payload");

  // 9) spec survives a NEW store instance (durability the memory store can't offer)
  const store2 = new PgVectorStore({ executor: db });
  const again = await store2.query("docs", { vector: [1, 0, 0], topK: 1 });
  assert(String(again[0].id) === "1", "new instance loads spec from meta table (persistent dimension lock)");

  // 10) upsert overwrites (same id)
  await store.upsert("docs", [{ id: 1, vector: [0, 0, 1], payload: { lang: "pt" } }]);
  const moved = await store.get("docs", [1]);
  assert(moved[0].payload.lang === "pt" && moved[0].vector[2] === 1, "upsert ON CONFLICT overwrites");

  // 11) delete
  const deleted = await store.delete("docs", [2]);
  assert(deleted === 1 && (await store.count("docs")) === 2, "delete by id");

  // 12) drop cleans up
  await store.dropCollection("docs");
  assert(!(await store.hasCollection("docs")), "dropCollection removes table + meta");

  console.log("\nALL GREEN — PgVectorStore behaves like the in-memory oracle, through the real Dbcube stack.");
  process.exit(0);
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
