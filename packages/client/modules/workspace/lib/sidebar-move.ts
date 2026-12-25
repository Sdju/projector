import { reorderVisible } from "./action-order.ts";

export type SidebarSide = "left" | "right";
export type SidebarAlign = "start" | "end";

/** Computes the next sidebar order and alignment lists for a single group move without side effects. */
export function computeSidebarGroupMove(input: {
  groups: Array<{ id: string; utility: boolean }>;
  defaultSide: (id: string) => SidebarSide;
  savedOrder: string[];
  alignOrder: string[];
  legacyOrder: string[];
  visibleIds: Set<string>;
  sourceId: string;
  destination: SidebarSide;
  targetAlign: SidebarAlign;
  targetId?: string;
  after?: boolean;
}): { saved: string[]; align: string[] } {
  const entry = (side: SidebarSide, id: string) => `${side}:${id}`;
  const assigned = (id: string, order: string[]): SidebarSide => {
    if (order.includes(entry("right", id))) return "right";
    if (order.includes(entry("left", id))) return "left";
    return input.defaultSide(id);
  };
  const alignOf = (id: string, order: string[]) => {
    if (order.includes(`end:${id}`)) return "end" as const;
    if (order.includes(`start:${id}`)) return "start" as const;
    const group = input.groups.find((item) => item.id === id);
    return group?.utility ? ("end" as const) : ("start" as const);
  };
  const sorted = [...input.groups].sort((a, b) => {
    const ai = input.legacyOrder.indexOf(a.id);
    const bi = input.legacyOrder.indexOf(b.id);
    return (ai < 0 ? input.legacyOrder.length : ai) - (bi < 0 ? input.legacyOrder.length : bi);
  });
  const current = assigned(input.sourceId, input.savedOrder);
  const ids = new Set([
    ...input.savedOrder,
    ...sorted.map((group) => entry(assigned(group.id, input.savedOrder), group.id)),
  ]);
  const alignChanged = alignOf(input.sourceId, input.alignOrder) !== input.targetAlign;
  const nextAlign = alignChanged
    ? [
        ...input.alignOrder.filter(
          (item) => item !== `start:${input.sourceId}` && item !== `end:${input.sourceId}`,
        ),
        `${input.targetAlign}:${input.sourceId}`,
      ]
    : input.alignOrder;
  if (input.destination === current && !input.targetId) {
    return { saved: input.savedOrder, align: nextAlign };
  }
  if (input.destination === current && input.targetId && !alignChanged) {
    const visible = sorted
      .filter(
        (group) =>
          input.visibleIds.has(group.id) &&
          alignOf(group.id, nextAlign) === input.targetAlign &&
          assigned(group.id, input.savedOrder) === input.destination,
      )
      .map((group) => entry(input.destination, group.id));
    return {
      saved: reorderVisible(
        [...ids],
        visible,
        entry(current, input.sourceId),
        entry(input.destination, input.targetId),
        !!input.after,
      ),
      align: nextAlign,
    };
  }
  ids.delete(entry(current, input.sourceId));
  const updated = [...ids];
  const anchor = input.targetId ? updated.indexOf(entry(input.destination, input.targetId)) : -1;
  const index = anchor < 0 ? updated.length : anchor + Number(!!input.after);
  updated.splice(index, 0, entry(input.destination, input.sourceId));
  return { saved: updated, align: nextAlign };
}
