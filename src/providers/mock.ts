import type { AIProvider, MockConfig } from "../types";

/**
 * Deterministic, dependency-free provider for tests, local dev and try-before-
 * you-pay demos. NOT semantically meaningful — embeddings are a token-hash
 * bag-of-words (similar texts → similar vectors), and chat replies echo how
 * many context blocks they received. Everything is reproducible byte-for-byte.
 */
export function createMockProvider(cfg: MockConfig): AIProvider {
  const dim = cfg.dimension ?? 64;

  const hash = (s: string): number => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h;
  };

  const embedOne = (text: string): number[] => {
    const v = new Array<number>(dim).fill(0);
    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const t of tokens) v[hash(t) % dim]! += 1;
    return v;
  };

  const chat: AIProvider["chat"] = async (messages) => {
    const user = [...messages].reverse().find((m) => m.role === "user");
    const content = user?.content ?? "";
    const nCtx = (content.match(/^\[\d+\]/gm) ?? []).length;
    const turns = messages.filter((m) => m.role === "assistant").length;
    return `[mock] grounded on ${nCtx} source(s), turn ${turns + 1}`;
  };

  return {
    name: "mock",
    capabilities: { embed: true, complete: true, chat: true, rerank: false },
    embeddingModel: `mock-${dim}`,
    embed: async (texts) => texts.map(embedOne),
    chat,
    complete: (prompt, opts) => chat([{ role: "user", content: prompt }], opts),
  };
}
