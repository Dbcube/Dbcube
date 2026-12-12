import type { ChatMessage } from "../types";

/** Prepend a system message if `system` is provided and none exists yet. */
export function withSystem(messages: ChatMessage[], system?: string): ChatMessage[] {
  if (!system) return messages;
  if (messages.some((m) => m.role === "system")) return messages;
  return [{ role: "system", content: system }, ...messages];
}

/** Throw a rich error for a failed HTTP call to an AI provider. */
export async function httpError(label: string, res: Response): Promise<never> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    /* ignore */
  }
  throw new Error(`${label} failed (HTTP ${res.status}): ${body || res.statusText}`);
}
