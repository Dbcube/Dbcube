import type { AIProvider, OpenAIConfig } from "../types";
import { withSystem, httpError } from "./util";

/**
 * OpenAI provider — covers BOTH embeddings (text-embedding-3-*) and
 * chat/generation (gpt-*) with a single key. The most self-contained provider
 * for a RAG setup.
 */
export function createOpenAIProvider(cfg: OpenAIConfig): AIProvider {
  const base = (cfg.baseURL || "https://api.openai.com/v1").replace(/\/$/, "");
  const chatModel = cfg.model || "gpt-4o-mini";
  const embModel = cfg.embeddingModel || "text-embedding-3-small";
  const headers = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${cfg.apiKey}`,
  });

  const embed: AIProvider["embed"] = async (texts, opts) => {
    const res = await fetch(`${base}/embeddings`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ model: opts?.model || embModel, input: texts }),
      signal: opts?.signal,
    });
    if (!res.ok) await httpError("OpenAI embeddings", res);
    const json: any = await res.json();
    return (json.data as any[]).map((d) => d.embedding as number[]);
  };

  const chat: AIProvider["chat"] = async (messages, opts) => {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        model: opts?.model || chatModel,
        messages: withSystem(messages, opts?.system),
        temperature: opts?.temperature,
        max_tokens: opts?.maxTokens,
      }),
      signal: opts?.signal,
    });
    if (!res.ok) await httpError("OpenAI chat", res);
    const json: any = await res.json();
    return json.choices?.[0]?.message?.content ?? "";
  };

  const complete: AIProvider["complete"] = (prompt, opts) =>
    chat([{ role: "user", content: prompt }], opts);

  return {
    name: "openai",
    capabilities: { embed: true, complete: true, chat: true, rerank: false },
    embeddingModel: embModel,
    embed,
    chat,
    complete,
  };
}
