import type { ChatMessageSnapshot } from "@ai-projector/plugin-api";

type MessageListener = (snapshot: ChatMessageSnapshot) => void;
type UnmountListener = (turnId: string) => void;

const mounted = new Map<string, ChatMessageSnapshot>();
const mountListeners = new Set<MessageListener>();
const updateListeners = new Set<MessageListener>();
const unmountListeners = new Set<UnmountListener>();

function safeCall<T>(listener: (arg: T) => void, arg: T, phase: string): void {
  try {
    listener(arg);
  } catch (error) {
    console.warn(`Ошибка подписчика чата (${phase}):`, error);
  }
}

export function notifyChatMessageMount(snapshot: ChatMessageSnapshot): void {
  mounted.set(snapshot.turnId, snapshot);
  for (const listener of mountListeners) safeCall(listener, snapshot, "mount");
}

export function notifyChatMessageUpdate(snapshot: ChatMessageSnapshot): void {
  mounted.set(snapshot.turnId, snapshot);
  for (const listener of updateListeners) safeCall(listener, snapshot, "update");
}

export function notifyChatMessageUnmount(turnId: string, element?: HTMLElement): void {
  const current = mounted.get(turnId);
  if (!current) return;
  if (element && current.element !== element) return;
  mounted.delete(turnId);
  for (const listener of unmountListeners) safeCall(listener, turnId, "unmount");
}

export function subscribeChatMessageMount(listener: MessageListener): () => void {
  mountListeners.add(listener);
  for (const snapshot of mounted.values()) safeCall(listener, snapshot, "mount");
  return () => {
    mountListeners.delete(listener);
  };
}

export function subscribeChatMessageUpdate(listener: MessageListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

export function subscribeChatMessageUnmount(listener: UnmountListener): () => void {
  unmountListeners.add(listener);
  return () => {
    unmountListeners.delete(listener);
  };
}

export function getMountedChatMessages(): readonly ChatMessageSnapshot[] {
  return [...mounted.values()];
}

export function clearChatMessageHooks(): void {
  mounted.clear();
  mountListeners.clear();
  updateListeners.clear();
  unmountListeners.clear();
}
