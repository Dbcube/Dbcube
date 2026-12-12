import type { AIProvider, AnthropicConfig } from "../types";
import { httpError } from "./util";

/**
 * Anthropic (Claude) provider — chat/generation only.
 *
 * IMPORTANT: Anthropic has no embeddings endpoint. `capabilities.embed` is
 * false and `embed()` throws with a clear message: pair Claude (the "agent"
 * provider) with an embedding provider (OpenAI or Ollama) in your vector config.
 */
export function createAnthropicProvider(cfg: AnthropicConfig): AIProvider {
  const base = (cfg.baseURL || "https://api.anthropic.com/v1").replace(/\/$/, "");
  const model = cfg.model || "claude-sonnet-5";
  const version = cfg.version || "2023-06-01";
  const headers = () => ({
    "Content-Type": "application/json",
    "x-api-key": cfg.apiKey,
    "anthropic-version": version,
  });

  const chat: AIProvider["chat"] = async (messages, opts) => {
    // Anthropic takes `system` separately from the message list.
    const system =
      opts?.system ||
      messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n") ||
      undefined;
    const msgs = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role, content: m.content }));

    const res = await fetch(`${base}/messages`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        model: opts?.model || model,
        system,
        messages: msgs,
        max_tokens: opts?.maxTokens ?? 1024,
        temperature: opts?.temperature,
      }),
      signal: opts?.signal,
    });
    if (!res.ok) await httpError("Anthropic messages", res);
    const json: any = await res.json();
    return (json.content as any[] | undefined)?.map((c) => c.text ?? "").join("") ?? "";
  };

  const complete: AIProvider["complete"] = (prompt, opts) =>
    chat([{ role: "user", content: prompt }], opts);

  const embed: AIProvider["embed"] = async () => {
    throw new Error(
      "Anthropic has no embeddings API. Configure an `embedding` provider (openai or ollama) alongside Claude as the `agent`."
    );
  };

  return {
    name: "anthropic",
    capabilities: { embed: false, complete: true, chat: true, rerank: false },
    embed,
    chat,
    complete,
  };
}
