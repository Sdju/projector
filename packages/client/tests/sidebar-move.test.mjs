import { expect, test } from "vite-plus/test";
import { computeSidebarGroupMove } from "../modules/workspace/lib/sidebar-move.ts";

const groups = [
  { id: "files", utility: false },
  { id: "hidden", utility: false },
  { id: "anchor", utility: false },
  { id: "last", utility: false },
  { id: "utility", utility: true },
  { id: "terminals", utility: false },
];

const defaultSide = (id) => (id === "terminals" ? "right" : "left");

test("computeSidebarGroupMove transfers side and alignment while preserving hidden slots", () => {
  const next = computeSidebarGroupMove({
    groups,
    defaultSide,
    savedOrder: ["left:files", "left:hidden", "left:anchor", "left:last", "right:terminals"],
    alignOrder: ["start:files"],
    legacyOrder: [],
    visibleIds: new Set(["files", "anchor", "last", "utility", "terminals"]),
    sourceId: "files",
    destination: "right",
    targetAlign: "end",
  });
  expect(next.saved).not.toContain("left:files");
  expect(next.saved).toContain("right:files");
  expect(next.saved.indexOf("left:hidden")).toBe(0);
  expect(next.align).toEqual(["end:files"]);
});

test("computeSidebarGroupMove keeps desktop side when reordering right-assigned groups", () => {
  const next = computeSidebarGroupMove({
    groups,
    defaultSide,
    savedOrder: ["right:files", "left:hidden", "right:anchor", "right:last", "right:terminals"],
    alignOrder: ["end:files", "end:anchor", "end:last"],
    legacyOrder: [],
    visibleIds: new Set(["files", "anchor", "last", "terminals"]),
    sourceId: "last",
    destination: "right",
    targetAlign: "end",
    targetId: "files",
    after: false,
  });
  expect(next.saved.filter((id) => id.startsWith("right:"))).toEqual([
    "right:last",
    "right:files",
    "right:anchor",
    "right:terminals",
  ]);
  expect(next.saved[1]).toBe("left:hidden");
  expect(next.align).toEqual(["end:files", "end:anchor", "end:last"]);
});

test("computeSidebarGroupMove updates alignment without changing saved order when no target", () => {
  const savedOrder = ["left:files", "left:anchor", "left:last"];
  const next = computeSidebarGroupMove({
    groups,
    defaultSide,
    savedOrder,
    alignOrder: ["start:last"],
    legacyOrder: [],
    visibleIds: new Set(["files", "anchor", "last"]),
    sourceId: "last",
    destination: "left",
    targetAlign: "end",
  });
  expect(next.saved).toBe(savedOrder);
  expect(next.align).toEqual(["end:last"]);
});

test("updateActionOrders serializes callbacks and reconciles with server after a lost response", async ({
  onTestFinished,
}) => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  let serverData = {
    "sidebar-layout:p1": ["left:files", "left:anchor"],
    "sidebar-align:p1": ["start:files"],
  };
  const requests = [];
  let dropNextPut = false;

  globalThis.fetch = async (url, options) => {
    if (url !== "/api/ide/action-order") throw new Error(`Unexpected url: ${JSON.stringify(url)}`);
    if (options?.method === "PUT") {
      const body = JSON.parse(options.body);
      requests.push(body);
      const entries = body.updates ?? [{ scope: body.scope, ids: body.ids }];
      serverData = {
        ...serverData,
        ...Object.fromEntries(entries.map(({ scope, ids }) => [scope, ids])),
      };
      if (dropNextPut) {
        dropNextPut = false;
        throw new Error("network reset after server commit");
      }
      return Response.json(serverData);
    }
    return Response.json(serverData);
  };

  const { updateActionOrders, useActionOrder } =
    await import("../modules/workspace/lib/action-order.ts");
  const layout = useActionOrder("sidebar-layout:p1");
  const align = useActionOrder("sidebar-align:p1");
  await layout.load();

  // Consecutive queued writes see the updated state from the previous write.
  await Promise.all([
    align.update((order) => [...order.filter((id) => id !== "start:files"), "end:files"]),
    updateActionOrders((current) => [
      { scope: "sidebar-layout:p1", ids: ["right:files", "left:anchor"] },
      {
        scope: "sidebar-align:p1",
        ids: [...(current["sidebar-align:p1"] ?? []), "end:anchor"],
      },
    ]),
  ]);

  expect(requests[0]).toEqual({ scope: "sidebar-align:p1", ids: ["end:files"] });
  expect(requests[1]).toEqual({
    updates: [
      { scope: "sidebar-layout:p1", ids: ["right:files", "left:anchor"] },
      { scope: "sidebar-align:p1", ids: ["end:files", "end:anchor"] },
    ],
  });
  expect(layout.order.value).toEqual(["right:files", "left:anchor"]);
  expect(align.order.value).toEqual(["end:files", "end:anchor"]);

  // Lost response after server commit reconciles in-memory state via GET.
  dropNextPut = true;
  await expect(
    updateActionOrders([
      { scope: "sidebar-layout:p1", ids: ["left:anchor", "right:files"] },
      { scope: "sidebar-align:p1", ids: ["start:anchor", "end:files"] },
    ]),
  ).rejects.toThrow("network reset after server commit");

  expect(layout.order.value).toEqual(["left:anchor", "right:files"]);
  expect(align.order.value).toEqual(["start:anchor", "end:files"]);
});
