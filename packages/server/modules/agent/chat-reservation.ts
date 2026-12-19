import { hotState } from "../hot-state/index.ts";

// Hold through the last history write, including startup before process.json exists.
// Attaching a viewer to an existing run never starts a second turn.
const owners = hotState("projectorChatReservations", () => new Set<string>());

export function reserveChat(chat: string): (() => void) | undefined {
  if (owners.has(chat)) return;
  owners.add(chat);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owners.delete(chat);
  };
}
