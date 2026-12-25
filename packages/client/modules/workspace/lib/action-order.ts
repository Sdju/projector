import { computed, ref, toValue, type MaybeRefOrGetter } from "vue";
import { discardResponseBody } from "../../../common/utilities/response-body.ts";

const orders = ref<Record<string, string[]>>({});
let loading: Promise<void> | undefined;
let writes = Promise.resolve();

function loadOrders() {
  loading ??= fetch("/api/ide/action-order")
    .then(async (response) => {
      if (!response.ok) {
        await discardResponseBody(response);
        throw new Error("Не удалось загрузить порядок кнопок");
      }
      orders.value = await response.json();
    })
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}

/** Reorder only the slots occupied by the items on this panel. */
export function reorderVisible(
  order: string[],
  visible: string[],
  from: string,
  to: string,
  after: boolean,
): string[] {
  const shown = new Set(visible);
  const reordered = order.filter((id) => shown.has(id) && id !== from);
  reordered.splice(reordered.indexOf(to) + Number(after), 0, from);
  let index = 0;
  return order.map((id) => (shown.has(id) ? reordered[index++]! : id));
}

export interface ActionOrderUpdate {
  scope: string;
  ids: string[];
}

/** Atomically saves one or more scopes in one request; on failure re-reads server state. */
export function updateActionOrders(
  change:
    | ActionOrderUpdate[]
    | ((current: Record<string, string[]>) => ActionOrderUpdate[] | undefined),
): Promise<boolean> {
  const pending = writes.then(async () => {
    await loadOrders();
    const updates = typeof change === "function" ? change(orders.value) : change;
    if (!updates?.length) return false;
    const body =
      updates.length === 1 ? { scope: updates[0]!.scope, ids: updates[0]!.ids } : { updates };
    try {
      const response = await fetch("/api/ide/action-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await discardResponseBody(response);
      if (!response.ok) throw new Error("Не удалось сохранить порядок кнопок");
    } catch (error) {
      try {
        const response = await fetch("/api/ide/action-order");
        if (response.ok) {
          orders.value = await response.json();
          loading = Promise.resolve();
        } else {
          await discardResponseBody(response);
        }
      } catch {
        // Keep the previous in-memory order if the server is unreachable.
      }
      throw error;
    }
    orders.value = {
      ...orders.value,
      ...Object.fromEntries(updates.map(({ scope, ids }) => [scope, ids])),
    };
    return true;
  });
  writes = pending.then(
    () => {},
    (error: unknown) => {
      console.error(error);
    },
  );
  return pending;
}

export function useActionOrder(scope: MaybeRefOrGetter<string>) {
  void loadOrders().catch(console.error);
  const order = computed(() => orders.value[toValue(scope)] ?? []);
  function sort<T>(items: T[], id: (item: T) => string): T[] {
    return [...items].sort((a, b) => {
      const ai = order.value.indexOf(id(a));
      const bi = order.value.indexOf(id(b));
      return (ai < 0 ? order.value.length : ai) - (bi < 0 ? order.value.length : bi);
    });
  }
  async function move(ids: string[], from: string, to: string, after: boolean, all = ids) {
    if (from === to || !ids.includes(from) || !ids.includes(to)) return;
    await update((saved) => {
      // Keep unavailable and hidden entries in the saved order.
      const merged = [...new Set([...saved, ...all])];
      return reorderVisible(merged, ids, from, to, after);
    });
  }
  async function update(change: (saved: string[]) => string[] | undefined) {
    const key = toValue(scope);
    await updateActionOrders((current) => {
      const ids = change(current[key] ?? []);
      return ids ? [{ scope: key, ids }] : undefined;
    });
  }
  return { load: loadOrders, order, sort, move, update };
}
