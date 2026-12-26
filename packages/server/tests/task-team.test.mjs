import { expect, test, vi } from "vite-plus/test";
import team from "../../../.projector/workflows/task-team.ts";
import { presets } from "../../../.projector/presets.json";

function setup(choice, replies) {
  return {
    signal: new AbortController().signal,
    canvas: { exclusive: true, read: () => ({ revision: 1, blocks: [] }), patch: vi.fn() },
    llm: vi.fn(async () => ({ text: choice })),
    ask: vi.fn(),
    agent: vi.fn(async () => ({ result: replies.shift() })),
  };
}

test.each([
  [1, ["Junior"]],
  [2, ["Junior", "Middle"]],
  [3, ["Middle", "Senior"]],
  [4, ["Senior", "Middle", "Senior"]],
  [5, ["Senior", "Senior", "Senior"]],
])(
  "automatic team route %i matches the preset and uses the designated roles",
  async (level, roles) => {
    const ctx = setup(
      level + " Причина",
      roles.map((_, i) => (i === roles.length - 1 && level > 1 ? "PASS: готово" : "Итог")),
    );
    const output = await team.run(ctx, team.input.parse({ task: "Проверка" }));
    expect(output.level).toBe(level);
    expect(ctx.agent.mock.calls.map(([options]) => options.roleName)).toEqual(roles);
    const route = ctx.canvas.patch.mock.calls.at(-1)[0].upsert.find((b) => b.id === "route");
    expect(route.text).toContain("Причина");
    expect(presets.find((p) => p.workflowId === team.id).form).toContain(
      route.text.split(" → ")[0],
    );
  },
);

test("unrecognized estimate asks on Canvas and offers a draft after three reviews", async () => {
  const ctx = setup("?", Array(3).fill(["Итог", "FIX: ошибка"]).flat());
  ctx.ask.mockResolvedValueOnce("2").mockResolvedValueOnce("stop");
  const result = await team.run(ctx, team.input.parse({ task: "Проверить" }));
  expect(result).toMatchObject({
    level: 2,
    approved: false,
    result: expect.stringContaining("FIX: ошибка"),
  });
  expect(ctx.agent).toHaveBeenCalledTimes(6);
  expect(ctx.ask).toHaveBeenCalledTimes(2);
});

test("manual route bypasses classification and rejects an unclear verdict", async () => {
  const ctx = setup("", ["Итог", "На вид хорошо"]);
  await expect(
    team.run(ctx, team.input.parse({ task: "Проверить", route: "Средняя" })),
  ).rejects.toThrow("вердикта");
  expect(ctx.llm).not.toHaveBeenCalled();
});
