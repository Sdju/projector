import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAgentBackend, unregisterAgentBackend } from "../modules/agent/index.ts";
import { attachEventStream } from "../modules/events/index.ts";
import { closeAnalyticsStore, readLatestLimitSamples } from "../modules/usage-analytics/index.ts";
import {
  readWatchedUsage,
  resetUsageWatch,
  startUsageWatch,
  stopUsageWatch,
  usageWatchDelay,
  watchedUsage,
} from "../modules/usage-watch/index.ts";

registerAgentBackend(
  { id: "watch-default", label: "Default", run: async () => {} },
  { asDefault: true },
);

const ready = (used) => ({
  status: "ready",
  checkedAt: Date.now(),
  windows: { weekly: { usedPercent: used, resetsAt: null, limited: false } },
});

/** A backend whose limits provider is the only per-agent piece of the whole pipeline. */
function register(id, read) {
  registerAgentBackend({ id, label: id, run: async () => {}, usage: { kind: "function", read } });
  onTestFinished(() => {
    try {
      unregisterAgentBackend(id);
    } catch {
      /* Another test may have cleaned the registry already. */
    }
  });
}

test("the watch reads once, serves the cache and re-reads on demand", async () => {
  resetUsageWatch();
  let reads = 0;
  register("watched-test", () => {
    reads += 1;
    return ready(reads);
  });
  try {
    const first = await readWatchedUsage("watched-test");
    expect(first).toMatchObject({ status: "ready" });
    expect(reads).toBe(1);

    expect(await readWatchedUsage("watched-test")).toBe(first);
    expect(reads).toBe(1);

    await readWatchedUsage("watched-test", { fresh: true });
    expect(reads).toBe(2);
    // An automatic refresh skips the interval of a healthy agent.
    await readWatchedUsage("watched-test", { fresh: "auto" });
    expect(reads).toBe(3);
    expect(watchedUsage("watched-test")).toMatchObject({ status: "ready" });
    expect(await readWatchedUsage("not-registered")).toBeUndefined();
  } finally {
    resetUsageWatch();
  }
});

test("concurrent reads of one agent share a single provider call", async () => {
  resetUsageWatch();
  let reads = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  register("single-flight", async () => {
    reads += 1;
    await gate;
    return ready(5);
  });
  try {
    const first = readWatchedUsage("single-flight");
    const second = readWatchedUsage("single-flight");
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(reads).toBe(1);
  } finally {
    resetUsageWatch();
  }
});

test("an unavailable answer backs off instead of retrying on every request", async () => {
  resetUsageWatch();
  let reads = 0;
  register("failing", () => {
    reads += 1;
    return { status: "unavailable", checkedAt: Date.now(), windows: null, message: "нет входа" };
  });
  try {
    await readWatchedUsage("failing");
    await readWatchedUsage("failing");
    expect(reads).toBe(1);
    expect(usageWatchDelay(0)).toBe(10 * 60_000);
    expect(usageWatchDelay(1)).toBe(30 * 60_000);
    expect(usageWatchDelay(2)).toBe(60 * 60_000);
    expect(usageWatchDelay(9)).toBe(2 * 60 * 60_000);

    // An automatic refresh after a turn keeps the backoff; the user's refresh ignores it.
    await readWatchedUsage("failing", { fresh: "auto" });
    expect(reads).toBe(1);
    await readWatchedUsage("failing", { fresh: true });
    expect(reads).toBe(2);
  } finally {
    resetUsageWatch();
  }
});

test("a successful read fills the limits history from the watch itself", async () => {
  const directory = await mkdtemp(join(tmpdir(), "projector-usage-watch-"));
  const previous = process.env.XDG_DATA_HOME;
  closeAnalyticsStore();
  process.env.XDG_DATA_HOME = directory;
  resetUsageWatch();
  try {
    register("history-test", () => ready(37));
    await readWatchedUsage("history-test");
    const samples = readLatestLimitSamples().filter((sample) => sample.agent === "history-test");
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({ window: "weekly", used: 37 });
  } finally {
    resetUsageWatch();
    closeAnalyticsStore();
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test("every read is pushed to open pages as an agent-usage event", async () => {
  resetUsageWatch();
  register("pushed", () => ready(12));
  const events = [];
  const stream = attachEventStream("usage-watch-test", true, (name, data) =>
    events.push({ name, data }),
  );
  try {
    await readWatchedUsage("pushed");
  } finally {
    stream.close();
    resetUsageWatch();
  }
  const pushed = events.filter((event) => event.name === "agent-usage");
  expect(pushed).toHaveLength(1);
  expect(pushed[0].data).toMatchObject({ agent: "pushed", usage: { status: "ready" } });
});

test("a restarted watch resumes agents that were already read", async () => {
  resetUsageWatch();
  vi.useFakeTimers();
  let reads = 0;
  register("resumed", () => {
    reads += 1;
    return ready(reads);
  });
  try {
    startUsageWatch();
    // The tick reads preferences from disk: wait for real I/O, not only for fake timers.
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(reads).toBe(1));
    stopUsageWatch();
    startUsageWatch();
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1000);
    await vi.waitFor(() => expect(reads).toBe(2));
  } finally {
    resetUsageWatch();
    vi.useRealTimers();
  }
});

test("a removed agent stops its timer instead of ticking every second", async () => {
  resetUsageWatch();
  vi.useFakeTimers();
  register("leaving", () => ready(1));
  try {
    startUsageWatch();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(watchedUsage("leaving")).toMatchObject({ status: "ready" }));
    unregisterAgentBackend("leaving");
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1000);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    resetUsageWatch();
    vi.useRealTimers();
  }
});

test("the watch starts once and stops without leaving timers", () => {
  resetUsageWatch();
  register("scheduled", () => ready(1));
  try {
    startUsageWatch();
    startUsageWatch();
    stopUsageWatch();
    expect(watchedUsage("scheduled")).toBeUndefined();
  } finally {
    resetUsageWatch();
  }
});
