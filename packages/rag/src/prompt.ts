import type { ChatMessage } from "@dbcube/ai";
import type { Source } from "./types";

const SYSTEM =
  "You are a precise assistant. Answer the user's question using ONLY the context below. " +
  "If the answer is not in the context, say you don't know — do not invent facts. " +
  "Cite the sources you used by their bracket number, e.g. [1], [2].";

/**
 * Build the grounded RAG message list: system instruction + optional prior
 * conversation + a user turn that embeds the retrieved chunks as numbered
 * context. Deterministic — the only non-deterministic step is the LLM call.
 */
export function buildRagMessages(
  question: string,
  sources: Source[],
  history: ChatMessage[] = []
): ChatMessage[] {
  const context =
    sources.length > 0
      ? sources.map((s, i) => `[${i + 1}] ${s.text}`).join("\n\n")
      : "(no relevant context found)";

  return [
    { role: "system", content: SYSTEM },
    ...history,
    { role: "user", content: `Context:\n${context}\n\nQuestion: ${question}` },
  ];
}
