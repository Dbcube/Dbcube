import type { AIProvider, ChatMessage } from "@dbcube/ai";
import type { RagCollection } from "./collection";
import type { AnswerResult, SearchOptions } from "./types";
import { buildRagMessages } from "./prompt";

/**
 * A stateful RAG conversation. Each `ask` retrieves fresh context from the
 * collection AND carries the prior turns, so follow-up questions ("and now
 * explain the pivots") stay grounded and coherent.
 */
export class ChatSession {
  private history: ChatMessage[] = [];

  constructor(private readonly collection: RagCollection, private readonly agent: AIProvider) {}

  async ask(question: string, opts: SearchOptions = {}): Promise<AnswerResult> {
    const sources = await this.collection.search(question, opts);
    const answer = await this.agent.chat(buildRagMessages(question, sources, this.history));
    this.history.push({ role: "user", content: question });
    this.history.push({ role: "assistant", content: answer });
    return { answer, sources };
  }

  /** The conversation so far. */
  get messages(): ChatMessage[] {
    return [...this.history];
  }

  /** Forget the conversation (retrieval is unaffected). */
  reset(): void {
    this.history = [];
  }
}
