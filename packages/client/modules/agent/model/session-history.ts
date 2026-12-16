import type { AgentRecentChat, AgentSessionInfo } from "../../agent-core/index.ts";

/**
 * One entry of the history: a native session of the agent, a chat tab of the project, or both of
 * them when the chat continues that session. The menu never shows the two as different things.
 */
export interface HistoryEntry extends AgentSessionInfo {
  /** The tab to open or focus, when the conversation has one. */
  chat?: string;
  /** A native session or archived chat is behind the row, so rename/pin/delete apply to it. */
  native?: boolean;
}

/** Merges native sessions and project chat tabs into the single list shown by the history menu. */
export function sessionHistory(
  sessions: readonly AgentSessionInfo[],
  recent: readonly AgentRecentChat[],
  unavailable?: (backend: string) => boolean,
): HistoryEntry[] {
  const entries = sessions.map((session): HistoryEntry => ({
    ...session,
    native: true,
  }));
  const bySession = new Map(entries.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  /** Auto-names of sessions that a chat already continues: leftover natives with that title go. */
  const boundNativeTitles = new Set<string>();
  for (const chat of recent) {
    const missing = unavailable?.(chat.backend);
    if (chat.session && !missing) {
      const known = bySession.get(chat.session);
      // The same conversation: keep one row, openable as its tab.
      if (known) {
        // Two tabs continued one session: the newest one stands for both.
        if (known.chat) continue;
        // Cursor names the session after the injected abilities ("Projector Widgets Guide");
        // the chat already has the user's words.
        boundNativeTitles.add(known.title);
        known.title = chat.title;
        known.chat = chat.chat;
        if (chat.updatedAt > (known.updatedAt ?? "")) known.updatedAt = chat.updatedAt;
        continue;
      }
      // Two tabs continued one session: the newest one stands for both.
      if (seen.has(chat.session)) continue;
      seen.add(chat.session);
    }
    entries.push({
      id: chat.chat,
      title: chat.title,
      updatedAt: chat.updatedAt,
      chat: chat.chat,
      native: false,
      ...(missing ? { agent: "Агент недоступен" } : {}),
    });
  }
  const boundTitles = new Set(
    entries.filter((entry) => entry.native && entry.chat).map((entry) => entry.title),
  );
  return entries
    .filter((entry) => {
      // An unbound native row with the same title as a chat-bound session is the leftover of a
      // resumed conversation, not a second chat. Cursor's auto-name is remembered separately
      // because the bound row already shows the chat's title.
      if (!entry.native || entry.chat || entry.parent) return true;
      return !boundTitles.has(entry.title) && !boundNativeTitles.has(entry.title);
    })
    .sort(
      (a, b) =>
        Number(b.pinned === true) - Number(a.pinned === true) ||
        (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
    );
}
