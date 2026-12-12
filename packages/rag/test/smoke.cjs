/**
 * End-to-end smoke test for @dbcube/rag — runs the WHOLE M1 pitch with zero
 * infra and zero API keys:
 *
 *   add(document) → chunk → embed → store
 *   search(text)  → embed query → KNN → sources
 *   answer(q)     → retrieve → grounded prompt → agent → { answer, sources }
 *   chat()        → stateful follow-ups with history
 *
 * Providers are deterministic mocks implementing the @dbcube/ai `AIProvider`
 * contract; the store is the @dbcube/vector in-memory reference. Swapping in
 * OpenAI/Anthropic/Ollama + pgvector/Qdrant must not change ANY of this code —
 * that is the whole point of the abstraction.
 */
const { createRagCollection, chunkText } = require("../dist/index.cjs");
const { InMemoryVectorStore } = require("../../vector/dist/index.cjs");

// ── Deterministic mock embedder: token-hash bag-of-words (similar text → similar vector)
const DIM = 64;
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}
function embedOne(text) {
  const v = new Array(DIM).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9áéíóúñ]+/g) || [];
  for (const t of tokens) v[hash(t) % DIM] += 1;
  return v;
}
const mockEmbedder = {
  name: "openai", // pretends; only the contract matters
  capabilities: { embed: true, complete: true, chat: true, rerank: false },
  embeddingModel: "mock-64",
  embed: async (texts) => texts.map(embedOne),
  complete: async () => "",
  chat: async () => "",
};

// ── Deterministic mock agent: proves it received the grounded context
const mockAgent = {
  name: "anthropic",
  capabilities: { embed: false, complete: true, chat: true, rerank: false },
  embed: async () => { throw new Error("no embed"); },
  complete: async (p) => `MOCK:${p.length}`,
  chat: async (messages) => {
    const user = messages.filter((m) => m.role === "user").pop();
    const nCtx = (user.content.match(/^\[\d+\]/gm) || []).length;
    const turns = messages.filter((m) => m.role === "assistant").length;
    return `Grounded answer using ${nCtx} source(s) [1] (turn ${turns + 1})`;
  },
};

const assert = (cond, label) => {
  if (!cond) { console.error(`✘ FAIL: ${label}`); process.exit(1); }
  console.log(`✔ ${label}`);
};

(async () => {
  // 0) chunker is deterministic with overlap
  const chunks = chunkText("a".repeat(1500), 800, 100);
  assert(chunks.length === 2 && chunks[0].length === 800, "chunkText splits with overlap");

  const docs = createRagCollection({
    store: new InMemoryVectorStore(),
    collection: "docs",
    dimension: DIM,
    embedder: mockEmbedder,
    agent: mockAgent,
    chunk: { size: 160, overlap: 20 },
  });

  // 1) ingest a multi-topic document → it chunks + embeds + stores
  const manual = [
    "Migrations in Dbcube are .alter.cube files. Run migrations with table:refresh; every migration is recorded in migrations.json and can be rolled back.",
    "Relations let you load related rows with the with() method. A many-to-many relation uses a pivot table declared in the cube schema.",
    "Seeders fill tables with test data. A seeder is a .seeder.cube file executed by seeder:add from the CLI.",
  ].join("\n\n");
  const stored = await docs.add(manual, { source: "manual.md", metadata: { lang: "en" } });
  assert(stored >= 3, `add() chunked+embedded+stored (${stored} chunks)`);

  // 2) semantic search retrieves the RIGHT chunk
  const hits = await docs.search("how do migrations and rollback work?", { topK: 2 });
  assert(hits.length > 0 && hits[0].text.toLowerCase().includes("migration"), "search() top hit is the migrations chunk");
  assert(hits[0].source === "manual.md" && hits[0].lang === "en", "search() carries source + metadata");

  // 3) answer() returns { answer, sources } grounded in retrieval
  const res = await docs.answer("How do migrations work?", { topK: 2 });
  assert(res.answer.startsWith("Grounded answer using 2 source(s)"), `answer() grounded: "${res.answer}"`);
  assert(res.sources.length === 2 && res.sources[0].text.toLowerCase().includes("migration"), "answer() sources are the retrieved chunks");

  // 4) chat() keeps history across turns
  const chat = docs.chat();
  const t1 = await chat.ask("How do I create a many-to-many relation?");
  const t2 = await chat.ask("And now explain the pivots?");
  assert(t1.answer.includes("(turn 1)") && t2.answer.includes("(turn 2)"), "chat() carries conversation history");
  assert(t1.sources[0].text.toLowerCase().includes("relation"), "chat() still retrieves per-question context");
  assert(chat.messages.length === 4, "chat.messages tracks 2 turns (user+assistant each)");

  // 5) guard: an embedder that cannot embed is rejected at construction
  let threw = false;
  try {
    createRagCollection({ store: new InMemoryVectorStore(), collection: "x", dimension: 4, embedder: mockAgent });
  } catch { threw = true; }
  assert(threw, "constructor rejects a provider without embed capability");

  console.log("\nALL GREEN — the full import→search→answer→chat pipeline works end-to-end.");
})().catch((e) => { console.error("✘ UNCAUGHT:", e); process.exit(1); });
