import { broadcastEvent } from "../events/index.ts";
import { publishHubActivity } from "../hub/index.ts";
import { hotState } from "../hot-state/index.ts";

/** A burst of changes is one read: status, waiting cards and the session arrive close together. */
const DELAY_MS = 300;

interface Pending {
  timer?: ReturnType<typeof setTimeout>;
}

// Vite reloads the module without dropping its timers: keep them across reloads.
const state = hotState<{ jobs?: Pending; runs?: Pending }>(
  "projectorAgentChangeEvents",
  () => ({}),
);

let activityTimer: ReturnType<typeof setTimeout> | undefined;

/** The Hub needs one signal, not one per status: devices report a burst once. */
function scheduleActivity(): void {
  if (activityTimer) return;
  activityTimer = setTimeout(() => {
    activityTimer = undefined;
    publishHubActivity();
  }, DELAY_MS);
  (activityTimer as { unref?: () => void }).unref?.();
}

function schedule(slot: "jobs" | "runs", event: string): void {
  const pending = (state[slot] ??= {});
  scheduleActivity();
  if (pending.timer) return;
  pending.timer = setTimeout(() => {
    pending.timer = undefined;
    broadcastEvent(event, { at: Date.now() });
  }, DELAY_MS);
  (pending.timer as { unref?: () => void }).unref?.();
}

/** The list of background jobs changed: pages read it again instead of polling it. */
export function jobsChanged(): void {
  schedule("jobs", "jobs-changed");
}

/** A live agent run started or ended: the activity island reads the list again. */
export function runsChanged(): void {
  schedule("runs", "runs-changed");
}

/** The server wrote to a saved chat (e.g. a background continuation): open tabs sync and rejoin. */
export function chatChanged(chat: string): void {
  if (!chat) return;
  broadcastEvent("chat-changed", { chat, at: Date.now() });
}
