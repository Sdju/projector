import type { TerminalSession } from "@ai-projector/core/modules/terminal/index.ts";

export type TerminalConnectionState = "offline" | "connecting" | "connected";

/** Строка статуса экрана терминала: завершение сессии или состояние WebSocket. */
export function terminalStatusText(
  session: TerminalSession,
  connection: TerminalConnectionState,
): string {
  if (session.status === "exited") {
    const failed = !session.stopRequested && session.exitCode !== 0;
    return `${failed ? "ошибка" : "завершён"} · код ${session.exitCode ?? "—"}`;
  }
  if (session.stopRequested) return "завершаю…";
  return connection === "connected"
    ? ""
    : connection === "connecting"
      ? "подключение…"
      : "нет соединения";
}
