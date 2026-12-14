import { expect, test, vi } from "vite-plus/test";
import demo from "../../../.projector/workflows/canvas-preset-demo.ts";

function workflowContext({ ask = "ship", canvas } = {}) {
  const patches = [];
  const doc = {
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    title: "Демо Canvas",
    revision: 1,
    blocks: [
      { id: "heading", type: "heading", text: "Демо Canvas" },
      { id: "run", type: "workflow", workflowId: "project/canvas-preset-demo" },
    ],
  };
  return {
    signal: new AbortController().signal,
    ask: vi.fn(async () => ask),
    step: async (_id, run) => run(),
    canvas: canvas
      ? {
          id: doc.id,
          blockId: "run",
          read: () => ({ ...doc, blocks: [...doc.blocks] }),
          patch(change) {
            patches.push(change);
            doc.revision += 1;
            for (const block of change.upsert ?? []) {
              const index = doc.blocks.findIndex((item) => item.id === block.id);
              if (index >= 0) doc.blocks[index] = block;
              else doc.blocks.push(block);
            }
            if (change.order) {
              doc.blocks = change.order.map((id) => doc.blocks.find((item) => item.id === id));
            }
            return { ...doc, blocks: [...doc.blocks] };
          },
        }
      : undefined,
    patches,
    doc,
  };
}

test("canvas demo paints steps and asks when bound", async () => {
  const ctx = workflowContext({ canvas: true, ask: "hold" });
  const output = await demo.run(ctx, demo.input.parse({ topic: "Стенд", delayMs: 0 }));
  expect(output).toMatchObject({
    topic: "Стенд",
    decision: "hold",
    shipped: false,
    canvas: { blockId: "run" },
  });
  expect(ctx.ask).toHaveBeenCalledOnce();
  expect(ctx.patches.length).toBe(3);
  const last = ctx.patches.at(-1);
  expect(last.order).toEqual([
    "heading",
    "plotter",
    "calc",
    "board",
    "progress",
    "pipeline",
    "score",
    "run",
  ]);
  expect(ctx.patches[0].script).toContain("usePersist");
  expect(last.setData).toMatchObject({ progress: 70 });
  expect(
    ctx.doc.blocks.find((block) => block.id === "pipeline").items.every((item) => item.done),
  ).toBe(true);
  expect(ctx.doc.blocks.find((block) => block.id === "score")).toMatchObject({ value: 70 });
});

test("canvas demo skips patches and questions when unbound and askConfirm is false", async () => {
  const ctx = workflowContext({ canvas: false });
  const output = await demo.run(
    ctx,
    demo.input.parse({ topic: "Офлайн", delayMs: 0, askConfirm: false }),
  );
  expect(output).toEqual({
    topic: "Офлайн",
    canvas: null,
    decision: "ship",
    shipped: true,
    userScale: 1,
  });
  expect(ctx.ask).not.toHaveBeenCalled();
  expect(ctx.patches).toEqual([]);
});
