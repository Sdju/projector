import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { migrateSettings } from "../app/migrations/migrate-settings.ts";
import { settingsSection, settingsFile } from "../modules/settings-store/index.ts";

import { writeJudgeSettings, readJudgeSettings } from "../modules/judge/settings.ts";
import { writeAppearance } from "../modules/appearance/index.ts";
let directory;
let previous;

beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  directory = await mkdtemp(join(tmpdir(), "projector-settings-store-"));
  process.env.XDG_DATA_HOME = directory;
});

afterEach(async () => {
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("independent sections share settings.json without overwriting each other", async () => {
  const alpha = settingsSection("alpha", (raw) => ({ count: Number(raw?.count ?? 0) }));
  const beta = settingsSection("beta", (raw) => (Array.isArray(raw) ? raw : []));

  await Promise.all([
    alpha.set({ count: 3 }),
    beta.update((list) => [...list, "one"]),
    beta.update((list) => [...list, "two"]),
  ]);

  expect(await alpha.read()).toEqual({ count: 3 });
  expect(await beta.read()).toEqual(["one", "two"]);
  const stored = JSON.parse(await readFile(settingsFile(), "utf8"));
  expect(stored).toEqual({ version: 1, alpha: { count: 3 }, beta: ["one", "two"] });
});

test("only the offline script imports settings and trust, once per section", async () => {
  const dir = dirname(settingsFile());
  await mkdir(join(dir, "agent"), { recursive: true });
  const save = (name, value) => writeFile(join(dir, name), JSON.stringify(value));
  const section = settingsSection("filesExclude", (raw) => raw ?? {});
  await save("files-exclude.json", { exclude: { dist: true } });
  await save("typography.json", { chat: 16 });
  await save("editor.json", { theme: "old" });
  await save("settings.json", { version: 1, editor: { theme: "new" } });
  await save("agent/role-trust.json", { version: 1, projects: { "/p": { hash: "a" } } });
  await save("trust.json", { version: 1, presets: {} });
  await save("agent/preset-trust.json", { version: 1, projects: { "/p": { hash: "revoked" } } });
  expect(await section.read()).toEqual({});
  expect(await migrateSettings()).toEqual({
    settings: ["filesExclude", "appearance"],
    trust: ["roles"],
  });
  expect(await section.read()).toEqual({ dist: true });
  expect(JSON.parse(await readFile(settingsFile(), "utf8"))).toMatchObject({
    editor: { theme: "new" },
    appearance: { fonts: { chat: 16 } },
  });
  expect(JSON.parse(await readFile(join(dir, "trust.json"), "utf8"))).toEqual({
    version: 1,
    presets: {},
    roles: { "/p": { hash: "a" } },
  });
  await section.set({});
  expect(await migrateSettings()).toEqual({ settings: [], trust: [] });
  expect(await section.read()).toEqual({});
  expect(await readFile(join(dir, "files-exclude.json"), "utf8")).toContain("dist");
});

test("migration splits launcher.json into settings.json#launcher and launcher-usage.json", async () => {
  const dir = dirname(settingsFile());
  const usageFile = join(dir, "launcher-usage.json");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "launcher.json"),
    JSON.stringify({
      mode: "window",
      shortcut: "Alt+Space",
      favorites: ["project:demo"],
      usage: { "project:demo": { count: 4, last: 1700000000000 } },
    }),
  );

  expect(await migrateSettings()).toEqual({
    settings: ["launcher"],
    trust: [],
    launcherUsage: true,
  });
  expect(JSON.parse(await readFile(settingsFile(), "utf8")).launcher).toEqual({
    mode: "window",
    shortcut: "Alt+Space",
    favorites: ["project:demo"],
  });
  expect(JSON.parse(await readFile(usageFile, "utf8"))).toEqual({
    "project:demo": { count: 4, last: 1700000000000 },
  });
  expect(await migrateSettings()).toEqual({ settings: [], trust: [] });

  // Partial migration restores missing launcher-usage.json without touching settings.json; usage: null is ignored.
  await rm(usageFile);
  expect(await migrateSettings()).toEqual({ settings: [], trust: [], launcherUsage: true });
  await writeFile(usageFile, JSON.stringify({ keep: { count: 9, last: 1 } }));
  await rm(settingsFile());
  await writeFile(join(dir, "launcher.json"), JSON.stringify({ mode: "native", usage: null }));
  expect(await migrateSettings()).toEqual({ settings: ["launcher"], trust: [] });
  expect(JSON.parse(await readFile(usageFile, "utf8"))).toEqual({ keep: { count: 9, last: 1 } });
});

test("migration validates trust before writing settings", async () => {
  const dir = dirname(settingsFile());
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "editor.json"), "{}");
  await writeFile(join(dir, "appearance-trust.json"), "{ broken");
  await expect(migrateSettings()).rejects.toThrow("appearance-trust.json");
  await expect(readFile(settingsFile())).rejects.toMatchObject({ code: "ENOENT" });
});

test("broken settings.json is preserved in .broken-* before writing a section", async () => {
  const file = settingsFile();
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "{ broken", "utf8");

  const section = settingsSection("alpha", (raw) => (typeof raw === "string" ? raw : "default"));

  expect(await section.read()).toBe("default");
  await section.set("fresh");
  expect(await section.read()).toBe("fresh");

  const backups = (await readdir(dirname(file))).filter((name) =>
    name.startsWith("settings.json.broken-"),
  );
  expect(backups).toHaveLength(1);
  expect(await readFile(join(dirname(file), backups[0]), "utf8")).toBe("{ broken");
});

test("unknown settings versions cannot be silently downgraded", async () => {
  const file = settingsFile();
  await mkdir(dirname(file), { recursive: true });
  const future = JSON.stringify({ version: 2, judge: { auto: false } });
  await writeFile(file, future);
  await expect(readJudgeSettings()).rejects.toThrow(/версия/);
  await expect(writeJudgeSettings({ auto: true })).rejects.toThrow(/версия/);
  expect(await readFile(file, "utf8")).toBe(future);
});

test("Judge accepts the client payload and rejects invalid risk and confidence without writing", async () => {
  const value = { ...(await readJudgeSettings()), yolo: true };
  expect(await writeJudgeSettings(value)).toEqual(value);
  await expect(writeJudgeSettings({ maxRisk: 4 })).rejects.toThrow(/maxRisk/);
  await expect(writeJudgeSettings({ confidence: "low" })).rejects.toThrow(/confidence/);
  expect(await readJudgeSettings()).toEqual(value);
});

test("a pending wallpaper download lets other writes finish and preserves concurrent theme edits", async () => {
  const started = Promise.withResolvers();
  const download = Promise.withResolvers();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => {
    started.resolve();
    return download.promise;
  });
  const pending = writeAppearance({
    themeSettings: { "frozen-glass": { backgroundUrl: "https://example.org/image.png" } },
  });
  try {
    await Promise.race([started.promise, pending]);
    await writeJudgeSettings({ auto: false });
    await writeAppearance({ themeSettings: { "frozen-glass": { seed: "lagoon" } } });
  } finally {
    fetch.mockRestore();
    download.resolve(new Response("image", { headers: { "Content-Type": "image/png" } }));
  }
  const saved = await pending;
  expect(saved.themeSettings["frozen-glass"]).toMatchObject({
    seed: "lagoon",
    backgroundUrl: expect.stringMatching(/^\/api\/appearance\/wallpaper/),
  });
  expect((await readJudgeSettings()).auto).toBe(false);
});
