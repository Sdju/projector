import { afterEach, expect, test, vi } from "vite-plus/test";
import { effectScope } from "vue";
import { useJobFollow } from "../modules/agent/modules/jobs/model/job-follow.ts";

const job = (status, rev) => ({
  id: "aaaaaaaaaaaa",
  backend: "codex",
  task: "do",
  projectId: "p1",
  cwd: "/project",
  unattended: false,
  status,
  rev,
  createdAt: 1,
  files: [],
  pending: [],
});
const reply = (status, rev) => ({
  ok: true,
  json: async () => ({ job: job(status, rev), journal: [] }),
});

afterEach(() => vi.unstubAllGlobals());

test("a finished job follows its new run after an action resumes it", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(reply("error", 1))
    .mockResolvedValueOnce(reply("running", 2))
    .mockResolvedValueOnce(reply("done", 3));
  vi.stubGlobal("fetch", fetchMock);
  const scope = effectScope();
  const followed = scope.run(() => useJobFollow(() => "aaaaaaaaaaaa"));
  await vi.waitFor(() => expect(followed.job.value?.status).toBe("error"));

  await followed.act(async () => {});

  await vi.waitFor(() => expect(followed.job.value?.status).toBe("done"));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  scope.stop();
});
