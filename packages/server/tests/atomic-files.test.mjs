import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  createJsonStore,
  InvalidJsonDataError,
  setAsideBroken,
  withFileLock,
  writeFileAtomic,
} from "../modules/atomic-files/index.ts";

let directory;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "projector-atomic-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a settings file is private, complete and leaves no temporary copy", async () => {
  const file = join(directory, "nested", "settings.json");
  await writeFileAtomic(file, '{"presets":[]}\n');
  expect(await readFile(file, "utf8")).toBe('{"presets":[]}\n');
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await readdir(join(directory, "nested"))).toEqual(["settings.json"]);
});

test("the mode option keeps a file readable by others when it must be", async () => {
  const file = join(directory, "shared.json");
  await writeFileAtomic(file, "{}\n", { mode: 0o644 });
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o644);
});

test("a failed rename removes the temporary file", async () => {
  const target = join(directory, "target");
  await mkdir(target);
  await writeFile(join(target, "keep.txt"), "ok", "utf8");
  await expect(writeFileAtomic(target, "text")).rejects.toThrow();
  expect(await readdir(directory)).toEqual(["target"]);
  expect(await readdir(target)).toEqual(["keep.txt"]);
});

test("a damaged file is moved aside instead of being overwritten", async () => {
  const file = join(directory, "state.json");
  await writeFile(file, "{ broken", "utf8");
  const backup = await setAsideBroken(file);
  expect(backup.startsWith(`${file}.broken-`)).toBe(true);
  expect(await readFile(backup, "utf8")).toBe("{ broken");
  await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

test("a file that is already gone has nothing to preserve", async () => {
  await expect(setAsideBroken(join(directory, "missing.json"))).resolves.toBeUndefined();
});

test("a copy that cannot be made is an error, not a phantom path", async () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  const file = join(directory, "state.json");
  await writeFile(file, "{ broken", "utf8");
  await chmod(directory, 0o500);
  try {
    await expect(setAsideBroken(file)).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe("{ broken");
  } finally {
    await chmod(directory, 0o700);
  }
});

test("tasks of one file run in order and a failure does not block the next", async () => {
  const file = join(directory, "queue.json");
  const order = [];
  const task = (name, delay, fail) => async () => {
    order.push(`start:${name}`);
    await pause(delay);
    order.push(`end:${name}`);
    if (fail) throw new Error(name);
    return name;
  };
  const first = withFileLock(file, task("a", 20));
  const failed = withFileLock(file, task("b", 1, true));
  const third = withFileLock(file, task("c", 1));
  await expect(failed).rejects.toThrow("b");
  expect(await first).toBe("a");
  expect(await third).toBe("c");
  expect(order).toEqual(["start:a", "end:a", "start:b", "end:b", "start:c", "end:c"]);
});

test("parallel writers under one lock keep every change", async () => {
  const file = join(directory, "list.json");
  await writeFile(file, "[]\n", "utf8");
  await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      withFileLock(file, async () => {
        const list = JSON.parse(await readFile(file, "utf8"));
        await pause(1);
        list.push(index);
        await writeFileAtomic(file, `${JSON.stringify(list)}\n`);
      }),
    ),
  );
  expect(JSON.parse(await readFile(file, "utf8"))).toHaveLength(20);
});

const listStore = (file, extra = {}) =>
  createJsonStore({
    file,
    empty: () => ({ items: [] }),
    parse: (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.items)) {
        throw new InvalidJsonDataError("Expected { items: [] }");
      }
      return { items: [...raw.items] };
    },
    ...extra,
  });

test("createJsonStore reads ENOENT and broken JSON without side effects, but throws on FS errors", async () => {
  const file = join(directory, "store.json");
  const store = listStore(file);

  expect(await store.read()).toEqual({ items: [] });

  await writeFile(file, "{ broken", "utf8");
  expect(await store.read()).toEqual({ items: [] });
  expect(await readFile(file, "utf8")).toBe("{ broken");
  expect((await readdir(directory)).filter((n) => n.startsWith("store.json.broken-"))).toEqual([]);

  await writeFile(file, "[]", "utf8");
  expect(await store.read()).toEqual({ items: [] });

  await rm(file);
  await mkdir(file);
  await expect(store.read()).rejects.toThrow();
});

test("createJsonStore sets aside broken files only before a real write", async () => {
  const file = join(directory, "items.json");
  const setAsideEvents = [];
  const store = listStore(file, {
    brokenError: "Файл повреждён",
    onSetAside: (info) => setAsideEvents.push(info),
  });

  await writeFile(file, "{ broken", "utf8");

  // Reject policy leaves the original untouched
  await expect(store.update(() => {}, { onBroken: "reject" })).rejects.toThrow("Файл повреждён");
  expect(await readFile(file, "utf8")).toBe("{ broken");

  // Error inside mutate also leaves the original untouched even under set-aside policy
  await expect(
    store.update(() => {
      throw new Error("validation failed");
    }),
  ).rejects.toThrow("validation failed");
  expect(await readFile(file, "utf8")).toBe("{ broken");

  // skipWrite leaves the original untouched
  await store.update((state, ctx) => {
    expect(ctx.wasBroken).toBe(true);
    ctx.skipWrite();
    return state;
  });
  expect(await readFile(file, "utf8")).toBe("{ broken");
  expect(setAsideEvents).toEqual([]);

  // Successful write moves the broken file aside and writes the new state
  const updated = await store.update((state) => {
    state.items.push("ok");
  });
  expect(updated).toEqual({ items: ["ok"] });
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ items: ["ok"] });
  expect(setAsideEvents).toHaveLength(1);
  expect(await readFile(setAsideEvents[0].backup, "utf8")).toBe("{ broken");
});

test("failed serialization leaves a damaged file in place", async () => {
  const file = join(directory, "items.json");
  await writeFile(file, "{ broken");
  const store = listStore(file, {
    serialize: () => {
      throw new Error("serialization failed");
    },
  });
  await expect(store.update(() => {})).rejects.toThrow("serialization failed");
  expect(await readdir(directory)).toEqual(["items.json"]);
  expect(await readFile(file, "utf8")).toBe("{ broken");
});

test("createJsonStore aborts write if setAside fails and recovers on the next update", async () => {
  const file = join(directory, "recover.json");
  await writeFile(file, "{ broken", "utf8");

  let failOnce = true;
  const store = listStore(file, {
    setAside: async (target) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("backup failed");
      }
      return setAsideBroken(target);
    },
  });

  const [failed, recovered] = await Promise.allSettled([
    store.update((state) => {
      state.items.push("first");
    }),
    store.update((state) => {
      state.items.push("second");
    }),
  ]);

  expect(failed.status).toBe("rejected");
  expect(recovered.status).toBe("fulfilled");
  if (recovered.status === "fulfilled") {
    expect(recovered.value).toEqual({ items: ["second"] });
  }
  const backups = (await readdir(directory)).filter((n) => n.startsWith("recover.json.broken-"));
  expect(backups).toHaveLength(1);
  expect(await readFile(join(directory, backups[0]), "utf8")).toBe("{ broken");
});

test("createJsonStore supports custom extension hooks (isBroken, onReadBroken, onUpdateBroken, onReadError, serialize)", async () => {
  const file = join(directory, "custom.json");
  class SchemaError extends Error {}
  const store = createJsonStore({
    file: () => file,
    empty: () => ({ value: 0 }),
    parse: (raw) => {
      if (!raw || typeof raw.value !== "number") throw new SchemaError("bad value");
      return { value: raw.value };
    },
    isBroken: (error) => error instanceof SyntaxError || error instanceof SchemaError,
    serialize: (state) => JSON.stringify(state),
    onReadBroken: () => ({ value: -1 }),
    onUpdateBroken: () => ({ value: 10 }),
  });

  await writeFile(file, '{"value":"oops"}', "utf8");
  expect(await store.read()).toEqual({ value: -1 });
  await expect(store.read({ onBroken: "reject" })).rejects.toThrow("bad value");

  const next = await store.update((state) => ({ value: state.value + 5 }));
  expect(next).toEqual({ value: 15 });
  expect(await readFile(file, "utf8")).toBe('{"value":15}');

  await rm(file);
  await mkdir(file);
  expect(await store.read({ onReadError: () => ({ value: 99 }) })).toEqual({ value: 99 });
});
