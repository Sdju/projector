import { openRealtimeTerminalSocket, type TerminalSocket } from "../../realtime/index.ts";

export type { TerminalSocket };

export function openTerminalSocket(url: URL): TerminalSocket {
  return openRealtimeTerminalSocket(url);
}
