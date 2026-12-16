import { expect, test } from "vite-plus/test";
import {
  hotState,
  hotStateKeys,
  readHotState,
  resetHotState,
  setHotState,
} from "../modules/hot-state/index.ts";

test("hot state survives a module reload and initializes once", async () => {
  const key = "projectorHotStateTestReload";
  resetHotState(key);
  try {
    let initializations = 0;
    const first = hotState(key, () => {
      initializations++;
      return { value: 1 };
    });
    const reloaded = await import("../modules/hot-state/index.ts?hot-state-reload");
    expect(reloaded.hotState(key, () => ({ value: 2 }))).toBe(first);
    expect(initializations).toBe(1);
    expect(reloaded.hotStateKeys()).toContain(key);
  } finally {
    resetHotState(key);
  }
});

test("scalar slots can be replaced, cleared with undefined, and read without initialization", () => {
  const key = "projectorHotStateTestScalar";
  resetHotState(key);
  try {
    expect(readHotState(key)).toBeUndefined();
    setHotState(key, true);
    expect(readHotState(key)).toBe(true);
    expect(hotStateKeys()).toContain(key);
    expect(setHotState(key, false)).toBe(false);
    expect(readHotState(key)).toBe(false);
    expect(setHotState(key, undefined)).toBeUndefined();
    expect(readHotState(key)).toBeUndefined();
    expect(hotStateKeys()).not.toContain(key);
    expect(key in globalThis).toBe(false);
  } finally {
    resetHotState(key);
  }
});

test("hotState inventories a slot that already existed on globalThis", () => {
  const key = "projectorHotStateTestPreexisting";
  resetHotState(key);
  const preexisting = { source: "external" };
  globalThis[key] = preexisting;
  try {
    expect(hotState(key, () => ({ source: "init" }))).toBe(preexisting);
    expect(hotStateKeys()).toContain(key);
    resetHotState();
    expect(hotStateKeys()).not.toContain(key);
    expect(globalThis[key]).toBeUndefined();
  } finally {
    resetHotState(key);
  }
});

test("reset removes every registered slot and its inventory", () => {
  resetHotState();
  const key = "projectorHotStateTestReset";
  const value = hotState(key, () => ({ count: 0 }));
  expect(hotStateKeys()).toContain(key);
  resetHotState();
  expect(hotStateKeys()).not.toContain(key);
  expect(readHotState(key)).toBeUndefined();
  expect(globalThis[key]).toBeUndefined();
  expect(hotState(key, () => ({ count: 1 }))).not.toBe(value);
  resetHotState();
});
