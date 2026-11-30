import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  createServerScope,
  disposePluginScope,
  replacePluginScope,
} from "../modules/agents/plugin/index.ts";
import { hashPackage } from "../modules/plugins/index.ts";
import {
  materializeProjectPlugin,
  pruneProjectPluginCache,
} from "../modules/project-plugins/cache.ts";

let dataHome = "";
let workDir = "";
const previousDataHome = process.env.XDG_DATA_HOME;

beforeEach(async () => {
  dataHome = await mkdtemp(join(tmpdir(), "projector-plugin-scope-data-"));
  workDir = await mkdtemp(join(tmpdir(), "projector-plugin-scope-work-"));
  process.env.XDG_DATA_HOME = dataHome;
});

afterEach(async () => {
  if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousDataHome;
  await rm(dataHome, { recursive: true, force: true });
  await rm(workDir, { recursive: true, force: true });
});

describe("server PluginScope", () => {
  test("runs disposers in LIFO order, aborts signal and isolates errors", () => {
    const order = [];
    const scope = createServerScope("@example/scope");
    scope.add(() => order.push("first"));
    scope.add(() => {
      order.push("throwing");
      throw new Error("boom");
    });
    scope.add(() => order.push("last"));
    expect(scope.signal.aborted).toBe(false);

    scope.dispose();
    expect(scope.disposed).toBe(true);
    expect(scope.signal.aborted).toBe(true);
    expect(order).toEqual(["last", "throwing", "first"]);

    // Adding to a disposed scope executes immediately.
    scope.add(() => order.push("late"));
    expect(order).toEqual(["last", "throwing", "first", "late"]);
  });

  test("replacePluginScope tears down previous scope for the same plugin", () => {
    const events = [];
    const first = replacePluginScope("@example/reloaded");
    first.add(() => events.push("first-disposed"));

    const second = replacePluginScope("@example/reloaded");
    expect(first.disposed).toBe(true);
    expect(second.disposed).toBe(false);
    expect(events).toEqual(["first-disposed"]);

    second.add(() => events.push("second-disposed"));
    disposePluginScope("@example/reloaded");
    expect(second.disposed).toBe(true);
    expect(events).toEqual(["first-disposed", "second-disposed"]);
  });
});

describe("hashPackage cache and project plugin cache pruning", () => {
  test("hashPackage caches unchanged trees and invalidates on file change", async () => {
    const pkgDir = join(workDir, "pkg");
    await mkdir(pkgDir, { recursive: true });
    await writeFile(join(pkgDir, "a.txt"), "hello", "utf8");

    const first = await hashPackage(pkgDir);
    const second = await hashPackage(pkgDir);
    expect(second).toBe(first);

    await writeFile(join(pkgDir, "a.txt"), "hello-updated", "utf8");
    const third = await hashPackage(pkgDir);
    expect(third).not.toBe(first);
  });

  test("materializeProjectPlugin prunes old hash folders and pruneProjectPluginCache clears all", async () => {
    const source = join(workDir, "src-plugin");
    const projectRoot = join(workDir, "project");
    await mkdir(source, { recursive: true });
    await mkdir(projectRoot, { recursive: true });
    await writeFile(join(source, "index.txt"), "v1", "utf8");

    const hash1 = await hashPackage(source);
    const cached1 = await materializeProjectPlugin(source, projectRoot, "@example/proj", hash1);
    const parent = dirname(cached1);
    expect(await readdir(parent)).toEqual([hash1]);

    await writeFile(join(source, "index.txt"), "v2-longer", "utf8");
    const hash2 = await hashPackage(source);
    await materializeProjectPlugin(source, projectRoot, "@example/proj", hash2);
    expect(await readdir(parent)).toEqual([hash2]);

    await pruneProjectPluginCache(projectRoot, "@example/proj");
    expect(await readdir(parent)).toEqual([]);
  });
});
