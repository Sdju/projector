import { trustFile } from "../modules/trusted-project-file/index.ts";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  createPreset,
  createProjectPreset,
  deletePreset,
  deleteProjectPreset,
  presetBundle,
  presetSettings,
  presetsFile,
  projectPresetState,
  projectPresetsRelativeFile,
  savePreset,
  saveProjectPreset,
  setProjectPresetTrust,
  trustedProjectPresets,
} from "../modules/agent-presets/index.ts";

let directory;
let project;
let previous;

beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  directory = await mkdtemp(join(tmpdir(), "projector-presets-"));
  process.env.XDG_DATA_HOME = join(directory, "data");
  project = await realpath(await mkdtemp(join(directory, "project-")));
  await mkdir(join(directory, "data", "projector"), { recursive: true });
  await writeFile(
    join(directory, "data", "projector", "projects.json"),
    JSON.stringify({ projects: [{ id: "p1", name: "Project", path: project, commands: [] }] }),
  );
});

afterEach(async () => {
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("global presets are created, updated and deleted", async () => {
  const created = await createPreset({
    title: "Ревью",
    description: "Проверить diff",
    prompt: "Проверь изменения и ничего не меняй.",
  });
  expect(created.file).toBe(presetsFile());
  expect(created.presets).toHaveLength(1);
  const preset = created.presets[0];
  expect(preset).toMatchObject({
    title: "Ревью",
    description: "Проверить diff",
    prompt: "Проверь изменения и ничего не меняй.",
  });
  expect(preset.id).toMatch(/^preset-[a-f0-9]{8}$/);

  const stored = JSON.parse(await readFile(presetsFile(), "utf8"));
  expect(stored.presets[0].prompt).toContain("Проверь изменения");

  const updated = await savePreset(preset.id, {
    title: "Старший ревьюер",
    prompt: "Сверяйся с AGENTS.md.",
    form: '<IntelligentForm summary="Ревью"><Field name="scope" label="Что проверить" /></IntelligentForm>',
  });
  expect(updated.presets[0]).toMatchObject({
    title: "Старший ревьюер",
    prompt: "Сверяйся с AGENTS.md.",
  });
  expect(updated.presets[0].form).toContain("<IntelligentForm");

  const removed = await deletePreset(preset.id);
  expect(removed.presets).toEqual([]);
});

test("a broken global presets file is set aside before creating a new preset", async () => {
  const file = presetsFile();
  const broken = '{"version":1,"presets":[{"id":"preset-keepme"';
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, broken, "utf8");

  const created = await createPreset({ title: "Новый", prompt: "Текст." });
  expect(created.presets).toHaveLength(1);

  const dir = dirname(file);
  const backups = (await readdir(dir)).filter((name) => name.startsWith("presets.json.broken-"));
  expect(backups).toHaveLength(1);
  expect(await readFile(join(dir, backups[0]), "utf8")).toBe(broken);
});

test("valid JSON with wrong global structure is preserved instead of replaced", async () => {
  for (const invalid of ["null", "[]", "{}", '{"version":1,"presets":"bad"}']) {
    const file = presetsFile();
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, invalid, "utf8");
    await createPreset({ title: "Новый", prompt: "Текст." });
    const backups = (await readdir(dirname(file))).filter((name) =>
      name.startsWith("presets.json.broken-"),
    );
    expect(backups.length).toBeGreaterThan(0);
    const copies = await Promise.all(
      backups.map((name) => readFile(join(dirname(file), name), "utf8")),
    );
    expect(copies).toContain(invalid);
    await rm(file, { force: true });
    for (const name of backups) await rm(join(dirname(file), name), { force: true });
  }
});

test("partial corruption keeps usable presets and preserves the original on create", async () => {
  const file = presetsFile();
  const dir = dirname(file);
  const first = { id: "one", title: "Первый", prompt: "A" };
  const last = { id: "two", title: "Второй", prompt: "B" };
  await mkdir(dir, { recursive: true });
  for (const invalid of [
    null,
    { title: "Без ID", prompt: "C" },
    { id: "three" },
    { ...first, prompt: "duplicate" },
  ]) {
    const original = JSON.stringify({ version: 1, presets: [first, invalid, last] });
    await writeFile(file, original);
    expect((await presetSettings()).presets).toEqual([first, last]);
    await expect(savePreset(first.id, last)).rejects.toThrow("поврежд");
    await expect(deletePreset(first.id)).rejects.toThrow("поврежд");
    expect(await readFile(file, "utf8")).toBe(original);
    expect(await readdir(dir)).toEqual(["presets.json"]);

    const created = await createPreset({ title: "Новый", prompt: "D" });
    expect(created.presets).toEqual([first, last, expect.objectContaining({ prompt: "D" })]);
    expect(JSON.parse(await readFile(file, "utf8")).presets).toEqual(created.presets);
    const backups = (await readdir(dir)).filter((name) => name.startsWith("presets.json.broken-"));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, backups[0]), "utf8")).toBe(original);
    await rm(join(dir, backups[0]));
  }
});

test("read or backup failure aborts preset creation without touching the original", async () => {
  const file = presetsFile();
  const dir = dirname(file);
  await mkdir(file, { recursive: true });
  await expect(createPreset({ title: "Новый", prompt: "Текст." })).rejects.toThrow();
  expect((await readdir(dir)).filter((name) => name.startsWith("presets.json.broken-"))).toEqual(
    [],
  );
  await rm(file, { recursive: true, force: true });

  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const broken = "{ broken";
    await writeFile(file, broken, "utf8");
    await chmod(dir, 0o500);
    try {
      await expect(createPreset({ title: "Новый", prompt: "Текст." })).rejects.toThrow();
      expect(await readFile(file, "utf8")).toBe(broken);
    } finally {
      await chmod(dir, 0o700);
    }
  }
});

test("save and delete reject a broken global presets file without moving it", async () => {
  const file = presetsFile();
  const dir = dirname(file);
  const broken = "{ broken";
  await mkdir(dir, { recursive: true });
  await writeFile(file, broken, "utf8");

  await expect(savePreset("preset-12345678", { title: "Новый", prompt: "Текст." })).rejects.toThrow(
    "поврежд",
  );
  await expect(deletePreset("preset-12345678")).rejects.toThrow("поврежд");

  expect(await readFile(file, "utf8")).toBe(broken);
  expect((await readdir(dir)).filter((name) => name.startsWith("presets.json.broken-"))).toEqual(
    [],
  );
});

test("parallel preset creations keep both and recover after a failure", async () => {
  const [a, b] = await Promise.all([
    createPreset({ title: "Первый", prompt: "A" }),
    createPreset({ title: "Второй", prompt: "B" }),
  ]);
  expect(a.presets).toHaveLength(1);
  expect(b.presets).toHaveLength(2);
  const stored = JSON.parse(await readFile(presetsFile(), "utf8"));
  expect(stored.presets.map((p) => p.title).sort()).toEqual(["Второй", "Первый"]);

  const file = presetsFile();
  await rm(file, { force: true });
  await mkdir(file, { recursive: true });
  await expect(createPreset({ title: "Сбойный", prompt: "Fail" })).rejects.toThrow();
  await rm(file, { recursive: true, force: true });

  const recovered = await createPreset({ title: "После сбоя", prompt: "OK" });
  expect(recovered.presets.map((p) => p.title)).toEqual(["После сбоя"]);
});

test("presets need a title and something to send", async () => {
  await expect(createPreset({ title: "", prompt: "Текст" })).rejects.toThrow("Некорректный");
  await expect(createPreset({ title: "Пусто", prompt: "   " })).rejects.toThrow("Некорректный");
  await expect(createPreset({ title: "Плохая форма", prompt: "", form: "  " })).rejects.toThrow(
    "Некорректный",
  );
  await expect(savePreset("unknown", { title: "Пресет", prompt: "Текст" })).rejects.toThrow(
    "Неизвестный",
  );
});

test("workflow presets persist workflowId and workflowInput without requiring prompt or form", async () => {
  const created = await createPreset({
    title: "Запустить DAG",
    description: "Синтетический стенд",
    prompt: "",
    workflowId: "project/synthetic-dag-demo",
    workflowInput: { mode: "fast", askConfirm: false },
    canvasTitle: "Стенд DAG",
    canvasBlockId: "run",
  });
  expect(created.presets).toHaveLength(1);
  expect(created.presets[0]).toMatchObject({
    title: "Запустить DAG",
    prompt: "",
    workflowId: "project/synthetic-dag-demo",
    workflowInput: { mode: "fast", askConfirm: false },
    canvasTitle: "Стенд DAG",
    canvasBlockId: "run",
  });

  // Invalid workflowId without prompt/form is rejected
  await expect(
    createPreset({ title: "Плохой workflow", prompt: "", workflowId: "../escape" }),
  ).rejects.toThrow("Некорректный");
});

test("a project preset created in Projector is trusted immediately", async () => {
  const created = await createProjectPreset("p1", {
    title: "Пресет проекта",
    prompt: "Сверься с README проекта.",
  });
  expect(created).toMatchObject({ projectId: "p1", exists: true, trusted: true });
  expect(created.presets).toHaveLength(1);
  expect(await trustedProjectPresets("p1")).toHaveLength(1);
  const bundle = await presetBundle("p1");
  expect(bundle.project?.presets).toHaveLength(1);
  expect(bundle.project?.trusted).toBe(true);

  const updated = await saveProjectPreset("p1", created.presets[0].id, {
    title: "Другой пресет",
    prompt: "Новый текст.",
  });
  expect(updated.trusted).toBe(true);
  expect((await projectPresetState("p1")).presets[0].title).toBe("Другой пресет");

  await deleteProjectPreset("p1", created.presets[0].id);
  expect((await projectPresetState("p1")).presets).toEqual([]);
});

test("a preset file that came with the repository stays untrusted", async () => {
  const file = join(project, projectPresetsRelativeFile);
  await mkdir(join(project, ".projector"), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      presets: [{ id: "preset-repo0001", title: "Из репозитория", prompt: "Проверь." }],
    }),
    "utf8",
  );
  expect((await projectPresetState("p1")).trusted).toBe(false);
  expect(await trustedProjectPresets("p1")).toEqual([]);

  const created = await createProjectPreset("p1", {
    title: "Пресет пользователя",
    prompt: "Сверься с README.",
  });
  expect(created.trusted).toBe(false);
  expect(created.presets).toHaveLength(2);
  expect(await trustedProjectPresets("p1")).toEqual([]);

  const trusted = await setProjectPresetTrust("p1", true);
  expect(trusted.trusted).toBe(true);
  expect(await trustedProjectPresets("p1")).toHaveLength(2);
});

test("a broken or escaping project file is reported and cannot be trusted", async () => {
  const file = join(project, projectPresetsRelativeFile);
  await mkdir(join(project, ".projector"), { recursive: true });
  await writeFile(file, "{ broken", "utf8");
  const broken = await projectPresetState("p1");
  expect(broken.trusted).toBe(false);
  expect(broken.problem).toContain("поврежд");
  await expect(setProjectPresetTrust("p1", true)).rejects.toThrow("нельзя доверять");

  await writeFile(file, JSON.stringify({ version: 1, presets: [] }), "utf8");
  const outside = join(directory, "outside-presets.json");
  await writeFile(outside, JSON.stringify({ version: 1, presets: [] }), "utf8");
  await rm(file);
  await symlink(outside, file);
  const escaped = await projectPresetState("p1");
  expect(escaped.trusted).toBe(false);
  expect(escaped.problem).toContain("за его пределы");
});

test("trust is bound to the file hash and the trust file is private", async () => {
  await createProjectPreset("p1", { title: "Пресет", prompt: "Текст." });
  await setProjectPresetTrust("p1", true);
  const file = join(project, projectPresetsRelativeFile);
  expect(await readFile(file, "utf8")).toContain("Пресет");

  await writeFile(file, JSON.stringify({ version: 1, presets: [] }), "utf8");
  expect((await projectPresetState("p1")).trusted).toBe(false);
  const trust = JSON.parse(await readFile(trustFile(), "utf8"));
  expect(trust.presets[await realpath(project)]).toMatchObject({
    hash: expect.any(String),
  });
});
