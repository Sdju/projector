import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  configureAgentUsageLimits,
  QUOTA_RESET_MAX_AGE_MS,
  quotaResetFromUsage,
  registerAgentBackend,
  runAgent,
  supplementFailureQuotaReset,
  unregisterAgentBackend,
} from "../modules/agent/index.ts";

const NOW = 1_800_000_000_000;
const futureSeconds = (ms = 2 * 60 * 60_000) => Math.floor((NOW + ms) / 1000);

const ready = (windows, checkedAt = NOW) => ({ status: "ready", checkedAt, windows });
const failure = (overrides = {}) => ({
  class: "usage_limit",
  message: "Достигнут лимит",
  code: "http_429",
  retryable: true,
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  configureAgentUsageLimits(undefined);
});

afterEach(() => {
  configureAgentUsageLimits(undefined);
  vi.useRealTimers();
});

describe("quota reset from a limits snapshot", () => {
  test("uses the only exhausted window and converts Unix seconds to ms", () => {
    const reset = futureSeconds();
    expect(
      quotaResetFromUsage(ready({ weekly: { usedPercent: 100, resetsAt: reset * 1000 } }), NOW),
    ).toBeUndefined();
    const usage = ready({
      weekly: { usedPercent: 100, resetsAt: reset, limited: true },
      rolling: { usedPercent: 25, resetsAt: futureSeconds(60_000), limited: false },
    });
    expect(quotaResetFromUsage(usage, NOW)).toBe(reset * 1000);
    // Percent 100 is exhausted even if an adapter left the explicit flag off.
    expect(
      quotaResetFromUsage(
        ready({ weekly: { usedPercent: 100, resetsAt: reset, limited: false } }),
        NOW,
      ),
    ).toBe(reset * 1000);
  });

  test("ignores stale, unavailable, past and ambiguous snapshots", () => {
    const reset = futureSeconds();
    expect(
      quotaResetFromUsage(
        ready({ weekly: { usedPercent: 100, resetsAt: reset, limited: true } }, NOW - 60_000),
        NOW,
      ),
    ).toBe(reset * 1000);
    expect(
      quotaResetFromUsage(
        ready(
          { weekly: { usedPercent: 100, resetsAt: reset, limited: true } },
          NOW - QUOTA_RESET_MAX_AGE_MS - 1,
        ),
        NOW,
      ),
    ).toBeUndefined();
    expect(
      quotaResetFromUsage(
        ready(
          { weekly: { usedPercent: 100, resetsAt: reset, limited: true } },
          NOW + QUOTA_RESET_MAX_AGE_MS + 1,
        ),
        NOW,
      ),
    ).toBeUndefined();
    expect(quotaResetFromUsage({ status: "unavailable", windows: null, checkedAt: NOW }, NOW)).toBe(
      undefined,
    );
    expect(
      quotaResetFromUsage(
        ready({ weekly: { usedPercent: 20, resetsAt: reset, limited: false } }),
        NOW,
      ),
    ).toBeUndefined();
    expect(
      quotaResetFromUsage(
        ready({ weekly: { usedPercent: 100, resetsAt: futureSeconds(-1_000), limited: true } }),
        NOW,
      ),
    ).toBeUndefined();
    expect(
      quotaResetFromUsage(
        ready({ weekly: { usedPercent: 100, resetsAt: null, limited: true } }),
        NOW,
      ),
    ).toBeUndefined();
    expect(
      quotaResetFromUsage(
        ready({
          rolling: { usedPercent: 100, resetsAt: futureSeconds(60_000), limited: true },
          weekly: { usedPercent: 100, resetsAt: reset, limited: true },
        }),
        NOW,
      ),
    ).toBeUndefined();
  });
});

describe("supplementing a failure", () => {
  test("keeps a reset from the error and only asks for a missing one", async () => {
    let reads = 0;
    configureAgentUsageLimits(async () => {
      reads += 1;
      return ready({ weekly: { usedPercent: 100, resetsAt: futureSeconds(), limited: true } });
    });
    const fromError = failure({ resetAt: NOW + 60_000 });
    expect(await supplementFailureQuotaReset(fromError, "agent")).toBe(fromError);
    expect(reads).toBe(0);

    const other = { ...failure(), class: "provider_error" };
    expect(await supplementFailureQuotaReset(other, "agent")).toBe(other);
    expect(reads).toBe(0);

    const supplemented = await supplementFailureQuotaReset(failure(), "agent");
    expect(supplemented.resetAt).toBe(futureSeconds() * 1000);
    expect(reads).toBe(1);
  });

  test("keeps the failure unchanged without a provider, on unavailability or an error", async () => {
    const missing = failure();
    expect(await supplementFailureQuotaReset(missing, "no-provider")).toBe(missing);

    configureAgentUsageLimits(async () => ({
      status: "unavailable",
      windows: null,
      checkedAt: NOW,
      message: "нет входа",
    }));
    expect(await supplementFailureQuotaReset(missing, "unavailable")).toBe(missing);

    configureAgentUsageLimits(async () => {
      throw new Error("provider failed");
    });
    expect(await supplementFailureQuotaReset(missing, "throwing")).toBe(missing);
  });

  test("a backend error event receives the watched reset before it is published", async () => {
    configureAgentUsageLimits(async () =>
      ready({ weekly: { usedPercent: 100, resetsAt: futureSeconds(), limited: true } }),
    );
    const id = "quota-reset-fake";
    registerAgentBackend({
      id,
      label: "Fake quota",
      async run(options) {
        const message = options.message;
        if (message === "plain") {
          options.emit("error", { error: "usage limit reached" });
          options.emit("done", {});
          return;
        }
        options.emit("error", {
          error: "Достигнут лимит",
          failure: failure(message === "with-reset" ? { resetAt: NOW + 30_000 } : {}),
        });
      },
    });
    try {
      const events = [];
      await runAgent({
        backend: id,
        message: "missing",
        cwd: process.cwd(),
        emit: (event, data) => events.push({ event, data }),
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        event: "error",
        data: { failure: { class: "usage_limit", resetAt: futureSeconds() * 1000 } },
      });

      const plain = [];
      await runAgent({
        backend: id,
        message: "plain",
        cwd: process.cwd(),
        emit: (event, data) => plain.push({ event, data }),
      });
      expect(plain.map((item) => item.event)).toEqual(["error", "done"]);
      expect(plain[0].data.failure).toMatchObject({
        class: "usage_limit",
        resetAt: futureSeconds() * 1000,
      });

      let reads = 0;
      configureAgentUsageLimits(async () => {
        reads += 1;
        return ready({ weekly: { usedPercent: 100, resetsAt: futureSeconds(), limited: true } });
      });
      const kept = [];
      await runAgent({
        backend: id,
        message: "with-reset",
        cwd: process.cwd(),
        emit: (event, data) => kept.push({ event, data }),
      });
      expect(kept[0].data.failure.resetAt).toBe(NOW + 30_000);
      expect(reads).toBe(0);
    } finally {
      try {
        unregisterAgentBackend(id);
      } catch {
        /* Already cleaned by test isolation. */
      }
    }
  });
});
