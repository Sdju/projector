import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  chatPresence,
  RELEASE_DELAY_MS,
  releases,
  viewers,
} from "../modules/agent-core/model/chat-state.ts";

afterEach(() => {
  vi.useRealTimers();
  for (const timer of releases.values()) clearTimeout(timer);
  releases.clear();
  viewers.clear();
});

test("two views of one chat keep the turn alive until the last view closes once", () => {
  vi.useFakeTimers();
  const abort = vi.fn();
  const first = chatPresence("chat-two-views", abort);
  const second = chatPresence("chat-two-views", abort);

  first.attach();
  second.attach();
  expect(viewers.get("chat-two-views")).toBe(2);

  first.release();
  expect(viewers.get("chat-two-views")).toBe(1);
  vi.advanceTimersByTime(RELEASE_DELAY_MS * 2);
  expect(abort).not.toHaveBeenCalled();

  // Duplicate release on an already detached view does not decrement the other viewer.
  first.release();
  expect(viewers.get("chat-two-views")).toBe(1);

  second.release();
  expect(viewers.has("chat-two-views")).toBe(false);
  vi.advanceTimersByTime(RELEASE_DELAY_MS - 1);
  expect(abort).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(abort).toHaveBeenCalledTimes(1);

  // Extra release after the last view closed does not schedule another abort.
  second.release();
  vi.advanceTimersByTime(RELEASE_DELAY_MS * 2);
  expect(abort).toHaveBeenCalledTimes(1);
});

test("reopening the same chat before the release delay cancels the delayed abort", () => {
  vi.useFakeTimers();
  const abort = vi.fn();
  const first = chatPresence("chat-reopen", abort);
  const second = chatPresence("chat-reopen", abort);

  first.attach();
  first.release();
  vi.advanceTimersByTime(RELEASE_DELAY_MS - 100);
  expect(abort).not.toHaveBeenCalled();

  second.attach();
  vi.advanceTimersByTime(RELEASE_DELAY_MS * 2);
  expect(abort).not.toHaveBeenCalled();
  expect(viewers.get("chat-reopen")).toBe(1);

  second.release();
  vi.advanceTimersByTime(RELEASE_DELAY_MS);
  expect(abort).toHaveBeenCalledTimes(1);
});
