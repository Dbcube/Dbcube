/**
 * L2 integration test — THE DREAM API, end to end.
 *
 *   db.table("kb").search("...").topK(2).withScore().get()
 *   db.table("kb").where("lang","=","es").search("...")   ← hybrid
 *   db.table("kb").answer("...") → { answer, sources }
 *   db.table("kb").chat() → multi-turn
 *
 * Runs through the REAL modified @dbcube/query-builder over the REAL stack
 * (core → daemon → Rust engine → Postgres+pgvector), with the keyless "mock"
 * provider configured via the `ai` block in dbcube.config.js.
 * Also proves the ADDITIVE guarantee: the classic builder path is untouched.
 */
const fs = require("fs");
const path = require("path");
const DatabaseMod = require("@dbcube/query-builder");
const Database = DatabaseMod.Database ?? DatabaseMod.default ?? DatabaseMod;

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  const db = new Database("vectest");

  // ── 0) ADDITIVE GUARANTEE: classic builder works exactly as always ──────────
  await db.raw(`DROP TABLE IF EXISTS classic_check`);
  await db.raw(`CREATE TABLE classic_check (id INT PRIMARY KEY, name TEXT, uuid TEXT)`);
  await db.table("classic_check").insert([{ id: 1, name: "unchanged" }]);
  const classic = await db.table("classic_check").where("id", "=", 1).get();
  assert(classic.length === 1 && classic[0].name === "unchanged", "classic builder path untouched (insert + where + get)");

  // ── 1) ingest with .add() ──────────────────────────────────────────────────
  try { await db.table("kb").clearEmbeddings(); } catch { /* first run */ }
  const manual = [
    "Migrations in Dbcube are .alter.cube files. Run migrations with table:refresh; every migration is recorded in migrations.json and can be rolled back.",
    "Relations let you load related rows with the with() method. A many-to-many relation uses a pivot table declared in the cube schema.",
    "Seeders fill tables with test data. A seeder is a .seeder.cube file executed by seeder:add from the CLI.",
  ].join("\n\n");
  const chunks = await db.table("kb").add(manual, { source: "manual.md", metadata: { lang: "en" } });
  assert(chunks >= 3, `.add() chunked+embedded+indexed (${chunks} chunks)`);

  // ── 2) .import() a real file ───────────────────────────────────────────────
  const tmpFile = path.join(__dirname, "guia.md");
  fs.writeFileSync(tmpFile, "Los triggers de Dbcube son funciones JavaScript que corren antes o después de cada escritura. Se definen en archivos .trigger.cube.");
  const imported = await db.table("kb").import(tmpFile, { metadata: { lang: "es" } });
  assert(imported.source === "guia.md" && imported.chunks >= 1, `.import(file) works (${imported.chunks} chunk from ${imported.source})`);

  // ── 3) THE DREAM QUERY: search + topK + withScore ──────────────────────────
  const hits = await db.table("kb").search("how do migrations and rollback work?").topK(2).withScore().get();
  assert(hits.length === 2 && hits[0].text.toLowerCase().includes("migration"), "search().topK(2).withScore().get() → right chunk first");
  assert(typeof hits[0].score === "number" && hits[0].score >= hits[1].score, "withScore() includes ordered scores");

  // withScore OFF → score stripped
  const noScore = await db.table("kb").search("migrations").topK(1).get();
  assert(!("score" in noScore[0]), "without withScore() the score is stripped");

  // ── 4) HYBRID: where() + search() ──────────────────────────────────────────
  const es = await db.table("kb").where("lang", "=", "es").search("triggers").topK(3).get();
  assert(es.length >= 1 && es.every(r => r.lang === "es"), "hybrid where(lang=es)+search() filters metadata");

  // ── 5) .answer() with sources ──────────────────────────────────────────────
  const res = await db.table("kb").topK(2).answer("How do migrations work?");
  assert(res.answer.includes("grounded on 2 source(s)"), `.answer() grounded: "${res.answer}"`);
  assert(res.sources.length === 2 && res.sources[0].text.toLowerCase().includes("migration"), ".answer() returns the retrieved sources");

  // ── 6) .chat() with memory ─────────────────────────────────────────────────
  const chat = db.table("kb").chat();
  const t1 = await chat.ask("How do I create a many-to-many relation?");
  const t2 = await chat.ask("And now explain the pivots?");
  assert(t1.answer.includes("turn 1") && t2.answer.includes("turn 2"), ".chat() keeps conversation history");

  // ── 7) .similarTo() excludes the record itself ─────────────────────────────
  const sim = await db.table("kb").similarTo("manual.md:0").topK(2).get();
  assert(sim.length >= 1 && !sim.some(r => r.id === "manual.md:0"), ".similarTo(id) returns neighbors, not itself");

  // ── 8) .vector(embedding) direct ───────────────────────────────────────────
  const { createProvider } = require("@dbcube/ai");
  const mock = createProvider({ provider: "mock", dimension: 64 });
  const [qv] = await mock.embed(["seeders test data"]);
  const byVec = await db.table("kb").vector(qv).topK(1).withScore().get();
  assert(byVec.length === 1 && byVec[0].text.toLowerCase().includes("seeder"), ".vector(embedding) searches with a precomputed embedding");

  // ── 9) durability: the vectors live in Postgres (vec_kb table) ─────────────
  const [{ n }] = await db.raw(`SELECT COUNT(*)::int AS n FROM vec_kb`);
  assert(Number(n) >= 4, `vectors are REAL rows in Postgres (vec_kb has ${n})`);

  fs.unlinkSync(tmpFile);
  console.log("\nALL GREEN — the dream API works end-to-end: db.table().search/answer/chat over the real Dbcube stack.");
  process.exit(0);
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
