import type { AIProvider, OllamaConfig } from "../types";
import { withSystem, httpError } from "./util";

/**
 * Ollama provider — fully local, no API key, no data leaves the machine.
 * Covers embeddings (e.g. nomic-embed-text) and chat (e.g. llama3). The
 * privacy/cost-friendly option.
 */
export function createOllamaProvider(cfg: OllamaConfig): AIProvider {
  const base = (cfg.url || "http://localhost:11434").replace(/\/$/, "");
  const chatModel = cfg.model || "llama3";
  const embModel = cfg.embeddingModel || "nomic-embed-text";

  const embed: AIProvider["embed"] = async (texts, opts) => {
    // /api/embeddings takes one prompt at a time; embed sequentially.
    const out: number[][] = [];
    for (const text of texts) {
      const res = await fetch(`${base}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: opts?.model || embModel, prompt: text }),
        signal: opts?.signal,
      });
      if (!res.ok) await httpError("Ollama embeddings", res);
      const json: any = await res.json();
      out.push(json.embedding as number[]);
    }
    return out;
  };

  const chat: AIProvider["chat"] = async (messages, opts) => {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: opts?.model || chatModel,
        messages: withSystem(messages, opts?.system),
        stream: false,
        options: { temperature: opts?.temperature },
      }),
      signal: opts?.signal,
    });
    if (!res.ok) await httpError("Ollama chat", res);
    const json: any = await res.json();
    return json.message?.content ?? "";
  };

  const complete: AIProvider["complete"] = (prompt, opts) =>
    chat([{ role: "user", content: prompt }], opts);

  return {
    name: "ollama",
    capabilities: { embed: true, complete: true, chat: true, rerank: false },
    embeddingModel: embModel,
    embed,
    chat,
    complete,
  };
}
