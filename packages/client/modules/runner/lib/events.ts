import { connectRealtimeEvents, type EventHandler } from "../../realtime/index.ts";
import { EVENT_NAMES } from "./event-names.ts";

export type { EventHandler };

/**
 * Subscribes the page to server events through the single browser-wide SharedWorker WebSocket
 * (falling back to SSE only when SharedWorker is disabled or unavailable).
 */
export function connectEvents(clientId: string, handler: EventHandler): void {
  connectRealtimeEvents(clientId, EVENT_NAMES, handler);
}
