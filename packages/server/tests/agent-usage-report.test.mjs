import { expect, test } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeHistoryStore, readAgentHistory, writeAgentHistory } from "../modules/agent/index.ts";
import { acpProgram } from "../modules/agents/acp/acp-programs.ts";
import { usageReportOf } from "../modules/agents/acp/index.ts";
import { createPluginAgent } from "../modules/agents/plugin/index.ts";
import { updateProjects } from "../modules/projects/index.ts";
import { closeSpendStore } from "../modules/spend/index.ts";
import { closeAnalyticsStore, usageAnalytics } from "../modules/usage-analytics/index.ts";

test("projector/usage keeps tokens, model and a recorded cost", () => {
  expect(
    usageReportOf({
      input: 120,
      output: 30,
      cacheRead: 400,
      cacheWrite: 20,
      model: "example-model",
      cost: 0.004,
      ignored: true,
    }),
  ).toEqual({
    input: 120,
    output: 30,
    cacheRead: 400,
    cacheWrite: 20,
    model: "example-model",
    cost: 0.004,
  });
  expect(usageReportOf({ input: 0, output: 0 })).toBeUndefined();
  expect(usageReportOf({ input: -1, output: "30" })).toBeUndefined();
});

test.each([undefined, "projector/usage", "acme/usage_v1"])(
  "plugin forwards projector/usage with usageReporting=%s",
  (usageReporting) => {
    const id = "usage-report-fixture-" + (usageReporting?.split("/")[0] ?? "unset");
    createPluginAgent({
      id,
      usageReporting,
      title: "Usage Fixture",
      command: "example-agent",
      args: ["acp"],
    });
    const program = acpProgram(id);
    const emitted = [];
    program.notifications["projector/usage"](
      {
        message: "",
        emit: (event, data) => emitted.push([event, data]),
        history: [],
      },
      { input: 10, output: 5, cacheRead: 3, cacheWrite: 2, model: "m" },
    );
    expect(emitted).toEqual([
      ["usage", { input: 10, output: 5, cacheRead: 3, cacheWrite: 2, model: "m" }],
    ]);
  },
);

function pluginUsageEvents(id, params) {
  createPluginAgent({
    id,
    title: "Usage Analytics Fixture",
    command: "example-agent",
    args: ["acp"],
  });
  const emitted = [];
  acpProgram(id).notifications["projector/usage"](
    {
      message: "",
      emit: (event, data) => emitted.push([event, data]),
      history: [],
    },
    params,
  );
  return emitted;
}

test("plugin projector/usage feeds analytics by agent, model, project and heatmap", async () => {
  const directory = await mkdtemp(join(tmpdir(), "projector-plugin-usage-analytics-"));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = directory;
  try {
    const now = new Date(2026, 11, 18, 12, 0, 0).getTime();
    const at = now - 2 * 3600000;
    const projectId = "plugin-analytics-project";
    await updateProjects((projects) =>
      projects.push({
        id: projectId,
        name: "Плагинный проект",
        path: "/tmp/plugin-analytics-project",
        url: "",
        icon: "",
        mode: "server",
        defaultCommandId: "",
        commands: [],
        createdAt: "",
      }),
    );

    const pricedId = "plugin-usage-priced";
    const unpricedId = "plugin-usage-unpriced";
    const silentId = "plugin-usage-silent";
    const priced = pluginUsageEvents(pricedId, {
      input: 120,
      output: 30,
      cacheRead: 400,
      cacheWrite: 20,
      model: "priced-model",
      cost: 0.004,
    });
    const unpriced = pluginUsageEvents(unpricedId, {
      input: 50,
      output: 10,
      cacheRead: 5,
      cacheWrite: 1,
      model: "unpriced-model",
    });
    expect(priced).toEqual([
      [
        "usage",
        {
          input: 120,
          output: 30,
          cacheRead: 400,
          cacheWrite: 20,
          model: "priced-model",
          cost: 0.004,
        },
      ],
    ]);
    expect(unpriced).toEqual([
      ["usage", { input: 50, output: 10, cacheRead: 5, cacheWrite: 1, model: "unpriced-model" }],
    ]);
    // A plugin without projector/usage sends no usage event at all.
    createPluginAgent({
      id: silentId,
      title: "Silent Usage Analytics Fixture",
      command: "example-agent",
      args: ["acp"],
    });

    const saveAnswer = (chat, backend, usage) =>
      writeAgentHistory(
        chat,
        [
          { id: `${chat}-u`, role: "user", text: "вопрос", tools: [], at },
          {
            id: `${chat}-a`,
            role: "assistant",
            text: "ответ",
            tools: [],
            at,
            ...(usage ? { usage } : {}),
          },
        ],
        { project: projectId, backend, title: chat },
      );
    await saveAnswer("priced-chat", pricedId, priced[0][1]);
    await saveAnswer("unpriced-chat", unpricedId, unpriced[0][1]);
    await saveAnswer("silent-chat", silentId);

    const savedUnpriced = await readAgentHistory("unpriced-chat");
    const savedUsage = savedUnpriced.find((turn) => turn.role === "assistant")?.usage;
    expect(savedUsage).toEqual({
      input: 50,
      output: 10,
      cacheRead: 5,
      cacheWrite: 1,
      model: "unpriced-model",
    });
    expect(savedUsage).not.toHaveProperty("cost");

    const result = await usageAnalytics(7, now);
    expect(result.totals).toMatchObject({
      tokens: 636,
      answers: 2,
      cost: 0.004,
      pricedAnswers: 1,
    });

    const byAgent = Object.fromEntries(result.byAgent.map((item) => [item.key, item]));
    expect(byAgent[pricedId]).toMatchObject({
      tokens: 570,
      answers: 1,
      cost: 0.004,
      pricedAnswers: 1,
    });
    expect(byAgent[unpricedId]).toMatchObject({
      tokens: 66,
      answers: 1,
      cost: 0,
      pricedAnswers: 0,
      recordedCost: 0,
      computedCost: 0,
    });
    expect(byAgent[silentId]).toBeUndefined();

    const byModel = Object.fromEntries(result.byModel.map((item) => [item.key, item]));
    expect(byModel["priced-model"]).toMatchObject({
      tokens: 570,
      cost: 0.004,
      pricedAnswers: 1,
    });
    expect(byModel["unpriced-model"]).toMatchObject({ tokens: 66, pricedAnswers: 0 });
    expect(byModel["модель не указана"]).toBeUndefined();

    expect(result.byProject).toEqual([
      expect.objectContaining({
        key: "Плагинный проект",
        tokens: 636,
        answers: 2,
        pricedAnswers: 1,
      }),
    ]);

    const heat = result.heatmap.find((day) => day.day === "2026-12-18");
    expect(heat).toMatchObject({ tokens: 636, answers: 2, cost: 0.004 });
  } finally {
    closeHistoryStore();
    closeAnalyticsStore();
    closeSpendStore();
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
