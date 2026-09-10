/**
 * QdrantStore integration test — the ORACLE check, round 2 (portability proof).
 *
 * Same behavioral suite that certifies memory + pgvector, now against a real
 * Qdrant (docker, :30056) over pure REST. Plus the two backend quirks the
 * driver must ABSORB so callers never see them:
 *   - Qdrant only accepts u64/UUID ids → string ids map to deterministic UUIDs
 *     and come back unchanged.
 *   - Qdrant fixes the metric per collection → per-query override throws clearly
 *     (capabilities.perQueryMetric = false).
 */
const { QdrantStore } = require("../../dist/index.cjs");

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  const store = new QdrantStore({ url: "http://localhost:30056" });

  await store.dropCollection("docs");

  // 1) lifecycle
  await store.createCollection({ name: "docs", dimension: 3, metric: "cosine" });
  assert(await store.hasCollection("docs"), "createCollection + hasCollection");
  assert((await store.listCollections()).includes("docs"), "listCollections");

  // 2) upsert (numeric ids)
  const n = await store.upsert("docs", [
    { id: 1, vector: [1, 0, 0], payload: { lang: "es", price: 50 } },
    { id: 2, vector: [0, 1, 0], payload: { lang: "en", price: 150 } },
    { id: 3, vector: [0.9, 0.1, 0], payload: { lang: "es", price: 80 } },
  ]);
  assert(n === 3, "upsert stored 3 records");

  // 3) KNN order + normalized scores — must match the oracle (1.000, ~0.994)
  const top = await store.query("docs", { vector: [1, 0, 0], topK: 2 });
  assert(String(top[0].id) === "1" && String(top[1].id) === "3", `KNN order: ${top.map(m => m.id).join(" > ")}`);
  assert(top[0].score > 0.999 && top[1].score > 0.99 && top[1].score < 1, `scores normalized (${top.map(m => m.score.toFixed(3)).join(", ")})`);

  // 4) minScore (normalized, higher = better)
  const strict = await store.query("docs", { vector: [1, 0, 0], minScore: 0.95 });
  assert(strict.length === 2, "minScore >= 0.95 keeps exactly ids 1,3");

  // 5) filters via Qdrant's native filter language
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

  // 8) get roundtrip
  const got = await store.get("docs", [1]);
  assert(got.length === 1 && got[0].vector.length === 3 && got[0].payload.lang === "es", "get() roundtrips vector + payload");

  // 9) LEAK ABSORPTION #1 — string ids (RAG uses "source:i") map to UUIDs invisibly
  await store.upsert("docs", [{ id: "manual.md:0", vector: [0, 0, 1], payload: { lang: "pt" } }]);
  const byString = await store.get("docs", ["manual.md:0"]);
  assert(byString.length === 1 && byString[0].id === "manual.md:0", "string id roundtrips unchanged (UUID mapping is invisible)");
  const hitString = await store.query("docs", { vector: [0, 0, 1], topK: 1 });
  assert(hitString[0].id === "manual.md:0" && hitString[0].payload.lang === "pt" && !("__dbcube_id" in hitString[0].payload), "search returns original string id, reserved key stripped");

  // 10) LEAK ABSORPTION #2 — per-query metric override throws clearly
  threw = false;
  try { await store.query("docs", { vector: [1, 0, 0], metric: "euclidean" }); } catch (e) { threw = /perQueryMetric/.test(e.message); }
  assert(threw && store.capabilities.perQueryMetric === false, "per-query metric override throws (capabilities.perQueryMetric=false)");

  // 11) spec survives a NEW instance (loaded from Qdrant collection info)
  const store2 = new QdrantStore({ url: "http://localhost:30056" });
  const again = await store2.query("docs", { vector: [1, 0, 0], topK: 1 });
  assert(String(again[0].id) === "1", "new instance loads spec from server");

  // 12) upsert overwrite, delete, drop
  await store.upsert("docs", [{ id: 1, vector: [0, 1, 0], payload: { lang: "fr" } }]);
  const moved = await store.get("docs", [1]);
  assert(moved[0].payload.lang === "fr", "upsert overwrites");
  assert((await store.delete("docs", [2])) === 1, "delete by id returns count");
  assert((await store.delete("docs", [2])) === 0, "deleting a missing id returns 0");
  await store.dropCollection("docs");
  assert(!(await store.hasCollection("docs")), "dropCollection");

  console.log("\nALL GREEN — QdrantStore behaves like the oracle. Same API, second real backend: PORTABILITY PROVEN.");
  process.exit(0);
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
