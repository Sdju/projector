import type { ChatState } from "./chat-state.ts";
import { answerPermission, answerQuestion, answerSecret } from "../api/client.ts";
export function chatRequests(state: ChatState) {
  async function decide(id: string, allow: boolean, always = false): Promise<void> {
    state.permissions = state.permissions.filter((item) => item.id !== id);
    try {
      await answerPermission(id, allow, always);
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось передать решение";
    }
  }

  async function answer(id: string, answers: Record<string, string[]> | null): Promise<void> {
    state.questions = state.questions.filter((item) => item.id !== id);
    try {
      await answerQuestion(id, answers);
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось передать ответ";
    }
  }

  /** The value is passed on once and dropped: the chat state keeps only the request. */
  async function answerSecretRequest(id: string, value: string | null): Promise<void> {
    state.secrets = state.secrets.filter((item) => item.id !== id);
    try {
      await answerSecret(id, value);
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось передать секрет";
    }
  }

  return { decide, answer, answerSecret: answerSecretRequest };
}
