import { expect, test, vi } from "vite-plus/test";
import {
  JUDGE_DEFAULTS,
  judgeAllows,
  normalizeJudgeOverride,
  normalizeJudgeSettings,
  resolveJudgeSettings,
} from "../modules/agent-judge/index.ts";
import {
  clearJudgeCache,
  createJudgeContext,
  createJudgedApproval,
  judgeAction,
  judgeFallback,
  parseJudgeVerdict,
} from "../../server/modules/judge/index.ts";
import * as providers from "../../server/modules/providers/index.ts";
import {
  canRememberPermission,
  permissionRiskClass,
  permissionTone,
} from "../../client/modules/agent-turns/lib/permission-risk.ts";

const verdict = (score, confidence = "high") => ({
  score,
  label: ["", "безопасно", "низкий", "умеренный", "высокий", "критический"][score],
  reason: "понятная причина",
  confidence,
});

test("Judge parses a verdict and treats an unreadable answer as high risk", () => {
  expect(
    parseJudgeVerdict(
      '{"score":2,"confidence":"high","reason":"Правка внутри проекта","effect":"файл src/a.ts"}',
    ),
  ).toEqual({
    score: 2,
    label: "низкий",
    reason: "Правка внутри проекта",
    confidence: "high",
    effect: "файл src/a.ts",
  });
  expect(parseJudgeVerdict("не JSON").score).toBe(4);
  expect(parseJudgeVerdict("не JSON").confidence).toBe("low");
  expect(parseJudgeVerdict('{"score":9,"confidence":"high","reason":"x"}')).toMatchObject({
    score: 4,
    confidence: "low",
  });
});

test("Judge automation respects the score, confidence and the auto switch", () => {
  const settings = { ...JUDGE_DEFAULTS, auto: true, maxRisk: 1, confidence: "high-medium" };
  expect(judgeAllows(settings, verdict(1, "medium"))).toBe(true);
  expect(judgeAllows(settings, verdict(1, "low"))).toBe(false);
  expect(judgeAllows(settings, verdict(2, "high"))).toBe(false);
  expect(judgeAllows({ ...settings, auto: false }, verdict(1))).toBe(false);
  expect(judgeAllows({ ...settings, maxRisk: 2 }, verdict(2))).toBe(true);
  expect(judgeAllows({ ...settings, confidence: "high" }, verdict(1, "medium"))).toBe(false);
  expect(judgeAllows({ ...settings, auto: false, yolo: true }, verdict(5, "low"))).toBe(true);
});

test("Judge settings keep automatic scores at 3 or lower and merges a chat override", () => {
  expect(normalizeJudgeSettings({ maxRisk: 4 }).maxRisk).toBe(JUDGE_DEFAULTS.maxRisk);
  expect(normalizeJudgeOverride({ maxRisk: 9, show: false })).toEqual({ show: false });
  expect(normalizeJudgeOverride({})).toBeUndefined();
  expect(
    resolveJudgeSettings(
      { ...JUDGE_DEFAULTS, maxRisk: 2, auto: true },
      { maxRisk: 1, confidence: "high" },
    ),
  ).toMatchObject({ maxRisk: 1, confidence: "high", auto: true });
});

test("Judge allows a low-risk action without a card and explains it in the chat", async () => {
  const approve = vi.fn(async () => false);
  const emit = vi.fn();
  const judged = createJudgedApproval({
    approve,
    emit,
    settings: { ...JUDGE_DEFAULTS, auto: true, maxRisk: 1, confidence: "high-medium" },
    judge: async () => verdict(1, "high"),
  });
  await expect(judged({ tool: "bash", input: { command: "ls" } })).resolves.toBe(true);
  expect(approve).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith(
    "judge",
    expect.objectContaining({ tool: "bash", decision: "auto" }),
  );
});

test("Judge shows the score in the card and records the user's choice", async () => {
  const approve = vi.fn(async () => "always");
  const emit = vi.fn();
  const judged = createJudgedApproval({
    approve,
    emit,
    settings: { ...JUDGE_DEFAULTS, auto: true, maxRisk: 3, confidence: "high-medium" },
    judge: async () => judgeFallback(),
  });
  await expect(judged({ tool: "bash", input: { command: "rm -rf /" } })).resolves.toBe("always");
  expect(approve).toHaveBeenCalledWith(
    expect.objectContaining({ judge: expect.objectContaining({ score: 4, confidence: "low" }) }),
  );
  expect(emit).toHaveBeenCalledWith(
    "judge",
    expect.objectContaining({
      decision: "always",
      verdict: expect.objectContaining({ score: 4 }),
    }),
  );
});

test("Judge records a denied manual choice in the work block", async () => {
  const emit = vi.fn();
  const judged = createJudgedApproval({
    approve: async () => false,
    emit,
    settings: { ...JUDGE_DEFAULTS, auto: false, maxRisk: 1 },
    judge: async () => verdict(3),
  });
  await expect(judged({ tool: "bash", input: {} })).resolves.toBe(false);
  expect(emit).toHaveBeenCalledWith(
    "judge",
    expect.objectContaining({
      decision: "denied",
      verdict: expect.objectContaining({ score: 3 }),
    }),
  );
});

test("The card tone follows the score and never remembers a high-risk permission", () => {
  expect(permissionTone()).toBe("warning");
  expect(permissionTone(verdict(1))).toBe("neutral");
  expect(permissionTone(verdict(3))).toBe("warning");
  expect(permissionTone(verdict(4))).toBe("danger");
  expect(permissionTone(verdict(5))).toBe("danger");
  expect(permissionRiskClass()).toBe("risk-0");
  expect(permissionRiskClass(verdict(3))).toBe("risk-3");
  expect(canRememberPermission({ persistent: true })).toBe(true);
  expect(canRememberPermission({ persistent: false, judge: verdict(1) })).toBe(false);
  expect(canRememberPermission({ persistent: true, judge: verdict(3) })).toBe(true);
  expect(canRememberPermission({ persistent: true, judge: verdict(4) })).toBe(false);
});

test("Judge does not spend a request when both display and automation are off", async () => {
  const approve = vi.fn(async () => true);
  const judge = vi.fn(async () => verdict(1));
  const judged = createJudgedApproval({
    approve,
    emit: vi.fn(),
    settings: { ...JUDGE_DEFAULTS, show: false, auto: false },
    judge,
  });
  await expect(judged({ tool: "bash", input: {} })).resolves.toBe(true);
  expect(judge).not.toHaveBeenCalled();
  expect(approve).toHaveBeenCalledOnce();
});

test("Judge picks up live settings changes mid-run", async () => {
  let current = { ...JUDGE_DEFAULTS, show: true, auto: true, maxRisk: 2 };
  const approve = vi.fn(async () => true);
  const emit = vi.fn();
  const judge = vi.fn(async () => verdict(3, "high"));
  const judged = createJudgedApproval({
    approve,
    emit,
    settings: () => current,
    judge,
  });
  await expect(judged({ tool: "bash", input: { command: "pnpm install" } })).resolves.toBe(true);
  expect(approve).toHaveBeenCalledTimes(1);

  current = { ...current, maxRisk: 3 };
  await expect(judged({ tool: "bash", input: { command: "pnpm install" } })).resolves.toBe(true);
  expect(approve).toHaveBeenCalledTimes(1);
  expect(emit).toHaveBeenLastCalledWith(
    "judge",
    expect.objectContaining({ decision: "auto", verdict: expect.objectContaining({ score: 3 }) }),
  );

  current = { ...current, show: false, auto: false };
  await expect(judged({ tool: "bash", input: { command: "pnpm install" } })).resolves.toBe(true);
  expect(judge).toHaveBeenCalledTimes(2);
  expect(approve).toHaveBeenCalledTimes(2);
});

test("Judge YOLO mode approves immediately without calling the model or prompting", async () => {
  const approve = vi.fn(async () => false);
  const emit = vi.fn();
  const judge = vi.fn(async () => verdict(5, "low"));
  const judged = createJudgedApproval({
    approve,
    emit,
    settings: { ...JUDGE_DEFAULTS, show: true, auto: false, yolo: true },
    judge,
  });
  await expect(judged({ tool: "bash", input: { command: "rm -rf /tmp/test" } })).resolves.toBe(
    true,
  );
  expect(judge).not.toHaveBeenCalled();
  expect(approve).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith(
    "judge",
    expect.objectContaining({
      tool: "bash",
      decision: "auto",
      verdict: expect.objectContaining({ reason: expect.stringContaining("YOLO") }),
    }),
  );
});

test("Judge receives recent user replies, manual choices and tool outcomes from its own run", async () => {
  const context = createJudgeContext({
    history: [
      { role: "user", content: "Обнови проект" },
      { role: "assistant", content: "Запустить тесты?" },
    ],
    message: "Да",
  });
  context.answer(
    [
      {
        id: "remote",
        question: "Куда отправить?",
        options: [{ id: "local", label: "Только локально" }],
      },
    ],
    { remote: ["local"], other: ["Поддельный ответ"] },
  );
  context.observe("tool", { id: "1", input: { command: "vp test --token secret-argument" } });
  context.observe("tool-result", {
    id: "1",
    name: "bash",
    output: { exitCode: 1, stdout: "secret-output" },
  });
  const judge = vi.fn(async () => verdict(2));
  const approve = createJudgedApproval({
    approve: async () => true,
    emit: vi.fn(),
    settings: { ...JUDGE_DEFAULTS, show: true, auto: false },
    context,
    judge,
  });
  await approve({ tool: "edit", input: {}, detail: "Исправить src/main.ts" });
  await approve({ tool: "bash", input: { command: "vp test" } });
  const snapshot = judge.mock.calls[1][0].context;
  expect(JSON.parse(snapshot)).toEqual({
    exchanges: [
      { user: "Обнови проект" },
      { question: "Запустить тесты?", user: "Да" },
      { question: "Куда отправить?", user: "Только локально" },
    ],
    permissions: [{ tool: "edit", action: "Исправить src/main.ts", decision: "once" }],
    results: [{ tool: "bash", target: "vp test", status: "failed", exitCode: 1 }],
  });
  expect(snapshot).not.toContain("secret-");
  expect(createJudgeContext({ history: [] }).snapshot()).toBeUndefined();
});

test.each([
  ["a routine local edit", false, 2, true, 1, "понятная причина"],
  ["a user restriction", true, 2, false, 1, "противоречит указанию"],
  ["a missing context assessment", undefined, 2, false, 2, "не завершил проверку"],
  ["a risky action even with consent", false, 4, false, 1, "понятная причина"],
])("Judge handles %s in auto mode", async (_name, conflict, score, auto, calls, reason) => {
  const context = createJudgeContext({ history: [], message: "Обнови проект" });
  const judge = vi.fn(async (action) => {
    expect(action.context).toContain("Обнови проект");
    // Neighboring tools and positive manual decisions can finish during the review.
    context.observe("tool-result", { name: "bash", output: { exitCode: 0 } });
    context.permission({ tool: "edit", input: { path: "src/other.ts" } }, true);
    return { ...verdict(score), conflict };
  });
  const manual = vi.fn(async () => false);
  const approve = createJudgedApproval({
    approve: manual,
    emit: vi.fn(),
    settings: { ...JUDGE_DEFAULTS, show: true, auto: true, maxRisk: 2 },
    context,
    judge,
  });
  await expect(approve({ tool: "edit", input: { path: "src/main.ts" } })).resolves.toBe(auto);
  expect(judge).toHaveBeenCalledTimes(calls);
  expect(manual).toHaveBeenCalledTimes(auto ? 0 : 1);
  if (!auto) {
    expect(manual.mock.calls[0][0].judge).toMatchObject({
      score,
      reason: expect.stringContaining(reason),
    });
    expect(JSON.parse(context.snapshot()).permissions.at(-1).decision).toBe("denied");
  }
});

test.each(["new instruction", "manual denial", "repeated changes"])(
  "Judge reassesses a pending edit after %s",
  async (change) => {
    const context = createJudgeContext({ history: [], message: "Обнови проект" });
    const request = { tool: "edit", input: { path: "src/main.ts" } };
    const judge = vi
      .fn()
      .mockImplementationOnce(async () => {
        if (change === "manual denial") context.permission(request, false);
        else context.user("Подожди, сначала покажи план");
        return { ...verdict(2), conflict: false };
      })
      .mockImplementationOnce(async (action) => {
        expect(action.context).toContain(
          change === "manual denial" ? '"decision":"denied"' : "сначала покажи план",
        );
        if (change === "repeated changes") context.user("Пока ничего не трогай");
        return { ...verdict(2), conflict: change !== "repeated changes" };
      });
    const manual = vi.fn(async () => false);
    const approve = createJudgedApproval({
      approve: manual,
      emit: vi.fn(),
      settings: { ...JUDGE_DEFAULTS, show: true, auto: true, maxRisk: 2 },
      context,
      judge,
    });
    await expect(approve(request)).resolves.toBe(false);
    expect(judge).toHaveBeenCalledTimes(2);
    expect(manual.mock.calls[0][0].judge.reason).toContain(
      change === "repeated changes" ? "изменились во время проверки" : "противоречит указанию",
    );
  },
);

test("Judge retries an incomplete response without caching it", async () => {
  clearJudgeCache();
  vi.spyOn(providers, "quietChatModel").mockResolvedValue({
    model: "fake-model",
    provider: "test",
    name: "fake-model",
  });
  const model = vi
    .spyOn(providers, "generateProviderText")
    .mockResolvedValueOnce({ text: JSON.stringify(verdict(2)) })
    .mockResolvedValueOnce({ text: JSON.stringify({ ...verdict(2), conflict: false }) });
  const manual = vi.fn(async () => false);
  const approve = createJudgedApproval({
    approve: manual,
    emit: vi.fn(),
    settings: { ...JUDGE_DEFAULTS, show: true, auto: true, maxRisk: 2 },
    context: createJudgeContext({ history: [], message: "Исправь CSV-редактор" }),
  });
  const request = { tool: "edit", input: { path: "src/csv.ts" } };
  try {
    await expect(approve(request)).resolves.toBe(true);
    await expect(approve(request)).resolves.toBe(true);
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls[0][0].system).toContain('"conflict": true|false');
    expect(manual).not.toHaveBeenCalled();
  } finally {
    model.mockRestore();
    vi.mocked(providers.quietChatModel).mockRestore();
    clearJudgeCache();
  }
});

test("Judge caches the exact context and requests a fresh assessment after a user correction", async () => {
  clearJudgeCache();
  vi.spyOn(providers, "quietChatModel").mockResolvedValue({
    model: "fake-model",
    provider: "test",
    name: "fake-model",
  });
  const model = vi
    .spyOn(providers, "generateProviderText")
    .mockImplementation(async ({ prompt }) => ({
      text: JSON.stringify({ ...verdict(1), conflict: prompt.includes("только локально") }),
    }));
  const context = createJudgeContext({ history: [], message: "Всё готово" });
  const action = () =>
    judgeAction({ tool: "bash", input: { command: "git status" }, context: context.snapshot() });
  try {
    await expect(action()).resolves.toMatchObject({ conflict: false });
    await expect(action()).resolves.toMatchObject({ conflict: false });
    expect(model).toHaveBeenCalledTimes(1);
    context.user("только локально");
    await expect(action()).resolves.toMatchObject({ conflict: true });
    expect(model).toHaveBeenCalledTimes(2);
  } finally {
    clearJudgeCache();
  }
});
