import { afterEach, expect, test, vi } from "vite-plus/test";
import { effectScope } from "vue";
import {
  continuationPrompt,
  useProjectJobs,
} from "../modules/agent/modules/jobs/model/project-jobs.ts";
import { shouldContinue } from "../modules/agent/modules/jobs/model/job-chat.ts";
import { resolveJobTitle, useJobTitles } from "../modules/agent/modules/jobs/model/job-titles.ts";
import { jobShortTitle } from "../modules/agent/modules/jobs/lib/job-name.ts";
import {
  jobCopyClearedLabel,
  jobEndedLabel,
} from "../modules/agent/modules/jobs/lib/job-labels.ts";

const job = (extra = {}) => ({
  id: "aaaaaaaaaaaa",
  backend: "codex",
  task: "fix it",
  projectId: "p1",
  cwd: "/work",
  unattended: false,
  status: "running",
  rev: 1,
  createdAt: 1,
  files: [],
  pending: [],
  ...extra,
});

const reply = (body) => ({ ok: true, json: async () => body });
afterEach(() => vi.unstubAllGlobals());

test("the watcher reports status changes and stops with its scope", async () => {
  const changes = [];
  let body = { jobs: [job()] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => reply(body)),
  );
  const scope = effectScope();
  const watcher = scope.run(() =>
    useProjectJobs("p1", (next, before) => changes.push([before?.status, next.status])),
  );
  await watcher.refresh();
  expect(watcher.jobs.value.map((item) => item.status)).toEqual(["running"]);
  body = { jobs: [job({ status: "done", rev: 2, result: "ok" })] };
  await watcher.refresh();
  expect(changes).toEqual([
    [undefined, "running"],
    ["running", "done"],
  ]);
  expect(watcher.jobs.value[0].result).toBe("ok");
  scope.stop();
});

test("a failed poll keeps the last known jobs and reports the reason", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, json: async () => ({ error: "нет связи" }) })),
  );
  const scope = effectScope();
  const watcher = scope.run(() => useProjectJobs("p1"));
  await watcher.refresh();
  expect(watcher.error.value).toBe("нет связи");
  expect(watcher.jobs.value).toEqual([]);
  scope.stop();
});

test("only a fresh finished job of this chat continues it once", () => {
  const now = Date.now();
  const running = job({ status: "running", origin: "p1", createdAt: now });
  const done = job({ status: "done", origin: "p1", createdAt: now });
  expect(shouldContinue(done, running, "p1", now)).toBe(true);
  expect(shouldContinue(done, undefined, "p1", now)).toBe(true);
  expect(shouldContinue(done, undefined, "other", now)).toBe(false);
  expect(shouldContinue(job({ status: "done", origin: "p1" }), undefined, "p1", now)).toBe(false);
  expect(shouldContinue(done, done, "p1", now)).toBe(false);
  expect(shouldContinue(job({ status: "stopped", origin: "p1" }), running, "p1", now)).toBe(false);
  expect(shouldContinue(done, undefined, "p1", now + 60_000)).toBe(false);
  // A long job that finished while the tab was away is still fresh by its end time.
  const finished = job({
    status: "done",
    origin: "p1",
    createdAt: now - 20 * 60_000,
    endedAt: now,
  });
  expect(shouldContinue(finished, undefined, "p1", now)).toBe(true);
});

test("the continuation prompt names the job and asks for the diff", () => {
  const text = continuationPrompt(job({ status: "done", worktree: { id: "x", branch: "b" } }));
  expect(text).toContain("aaaaaaaaaaaa");
  expect(text).toContain("ide.agent.job.diff");
  expect(text).toContain("изолированной копии");
  const named = continuationPrompt(job({ status: "done" }), "Починить guard");
  expect(named).toContain("«Починить guard»");
  expect(named).toContain("aaaaaaaaaaaa");
  const failed = continuationPrompt(job({ status: "error", error: "boom" }));
  expect(failed).toContain("Ошибка: boom");
  expect(failed).not.toContain("изолированной копии");
});

test("a finished job shows its end time and when its isolated copy was cleaned", () => {
  expect(jobEndedLabel(new Date(2026, 11, 18, 20, 15).getTime())).toMatch(/^завершено .*20:15$/);
  expect(
    jobCopyClearedLabel({
      worktreeCleared: true,
      worktreeClearedAt: new Date(2026, 11, 18, 20, 16).getTime(),
      worktreeClearedBranch: "projector/12345678",
    }),
  ).toBe("копия projector/12345678 очищена " + "18.12, 20:16");
  expect(jobCopyClearedLabel({ worktreeCleared: true })).toBe("копия очищена");
  expect(
    jobCopyClearedLabel({ worktreeCleared: true, worktreeTransferredTo: "abcdef123456" }),
  ).toBe("копия передана заданию abcdef123456");
  expect(jobCopyClearedLabel({})).toBe("");
});

test("a long job task gets a short name for the header and the note", () => {
  expect(jobShortTitle("  fix   it  ")).toBe("fix it");
  expect(jobShortTitle("Первое предложение. Второе предложение с длинным хвостом", 30)).toBe(
    "Первое предложение.",
  );
  const long = jobShortTitle("слово ".repeat(40), 40);
  expect(long.length).toBeLessThanOrEqual(41);
  expect(long.endsWith("…")).toBe(true);
  expect(jobShortTitle("")).toBe("Задание");
});

test("a job takes the session name the agent gave it, once the session list has it", async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      sessions: [
        { id: "ses_named", title: "Починить read-only guard" },
        { id: "ses_other", title: "Другое" },
      ],
    }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const running = job({
    id: "named",
    projectId: "names-project",
    sessionId: "ses_named",
    status: "running",
  });
  const scope = effectScope();
  const names = scope.run(() =>
    useJobTitles(
      () => "names-project",
      () => [running],
    ),
  );
  await vi.waitFor(() => expect(names.value.get("named")).toBe("Починить read-only guard"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await resolveJobTitle(running)).toBe("Починить read-only guard");
  // A job in an isolated copy keeps the short task: its session lives in another folder.
  expect(await resolveJobTitle(job({ sessionId: "ses_named", worktree: { id: "w" } }))).toBe(
    "fix it",
  );
  scope.stop();
});
