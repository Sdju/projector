import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { dataDir, providersPath } from "../modules/app-paths/index.ts";

afterEach(() => vi.unstubAllEnvs());

test("Vitest without workspace setup cannot use an inherited profile", () => {
  vi.stubEnv("PROJECTOR_TEST_ROOT", undefined);
  expect(() => providersPath()).toThrow(/изолированного тестового профиля/);
});

test("profile isolation is checked again after changing XDG_DATA_HOME", () => {
  const root = process.env.PROJECTOR_TEST_ROOT;
  expect(dataDir()).toBe(join(root, "data", "projector"));
  for (const home of [undefined, "", root + "-other", join(root, "..", "outside")]) {
    vi.stubEnv("XDG_DATA_HOME", home);
    expect(() => dataDir()).toThrow(/изолированного тестового профиля/);
  }
});

test("a linked profile cannot redirect a test into another directory", async () => {
  const root = process.env.PROJECTOR_TEST_ROOT;
  const home = join(root, "linked");
  await mkdir(home);
  await symlink(root, join(home, "projector"), "junction");
  vi.stubEnv("XDG_DATA_HOME", home);
  expect(() => providersPath()).toThrow(/изолированного тестового профиля/);
});
