import { discardResponseBody } from "../../../common/utilities/response-body.ts";
import { announceChat } from "./chat-sync.ts";
import { queued, savedQueue, saves, type ChatState } from "./chat-state.ts";

/**
 * Saves the chat to the server. Events arrive far faster than a save takes: saves queued behind
 * the running one collapse into a single request carrying the newest state. The project and agent
 * name the chat in the project's list of chats.
 */
export function saveChat(
  key: string,
  url: string,
  state: ChatState,
  index?: { project: string; backend: string },
) {
  if (queued.has(key)) return;
  queued.add(key);
  const saving = (saves.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      queued.delete(key);
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: state.turns,
          queue: savedQueue(state.queue),
          features: state.featureOverrides ?? null,
          judge: state.judgeOverride ?? null,
          role: state.roleSnapshot ?? null,
          ...(index ? { projectId: index.project, backend: index.backend } : {}),
        }),
      });
      if (!response.ok) {
        // A proxy in front of the server answers a rejected request with its own page, not JSON:
        // the status is then the only thing that explains the failure (a body limit, for one).
        const detail = await response.json().then(
          (data) => (typeof data?.error === "string" ? data.error : `HTTP ${response.status}`),
          () => `HTTP ${response.status}`,
        );
        throw new Error(`Не удалось сохранить историю чата: ${detail}`);
      }
      await discardResponseBody(response);
      announceChat(key);
    });
  saves.set(key, saving);
  void saving.catch((error) => {
    state.error = error.message;
  });
}
