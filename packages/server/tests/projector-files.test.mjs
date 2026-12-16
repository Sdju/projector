import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { createAgentTools } from "../modules/agents/projector/agent-tools.ts";
import {
  editProjectText,
  readProjectText,
  resolveInside,
  writeProjectText,
} from "../modules/agents/projector/modules/tools/projector-files.ts";

async function withProject(run) {
  const directory = await mkdtemp(join(tmpdir(), "projector-files-"));
  const project = join(directory, "project");
  await mkdir(project, { recursive: true });
  try {
    await run(project);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("read_file returns project text and rejects secrets", async () => {
  await withProject(async (project) => {
    await writeFile(join(project, "note.txt"), "hello\n");
    await writeFile(join(project, ".env"), "SECRET=1\n");
    expect(await readProjectText(project, "note.txt")).toMatchObject({
      path: "note.txt",
      text: "hello\n",
      truncated: false,
    });
    await expect(readProjectText(project, ".env")).rejects.toThrow(/секрет|вне проекта/i);
    await expect(resolveInside(project, "../outside")).rejects.toThrow(/вне проекта/i);
  });
});

test("write_file creates nested files and overwrites existing ones", async () => {
  await withProject(async (project) => {
    const created = await writeProjectText(project, "src/new.ts", "export const a = 1;\n");
    expect(created).toMatchObject({ path: "src/new.ts", created: true });
    expect(await readFile(join(project, "src/new.ts"), "utf8")).toBe("export const a = 1;\n");

    const overwritten = await writeProjectText(project, "src/new.ts", "export const a = 2;\n");
    expect(overwritten).toMatchObject({ path: "src/new.ts", created: false });
    expect(await readFile(join(project, "src/new.ts"), "utf8")).toBe("export const a = 2;\n");
  });
});

test("edit_file replaces a unique fragment and rejects ambiguous ones", async () => {
  await withProject(async (project) => {
    await writeFile(join(project, "dup.txt"), "one\ntwo\none\n");
    await expect(editProjectText(project, "dup.txt", "one", "uno")).rejects.toThrow(
      /встречается 2/i,
    );

    const replaced = await editProjectText(project, "dup.txt", "two", "dos");
    expect(replaced).toMatchObject({ path: "dup.txt", replacements: 1 });
    expect(await readFile(join(project, "dup.txt"), "utf8")).toBe("one\ndos\none\n");

    const all = await editProjectText(project, "dup.txt", "one", "uno", true);
    expect(all.replacements).toBe(2);
    expect(await readFile(join(project, "dup.txt"), "utf8")).toBe("uno\ndos\nuno\n");
  });
});

test("main agent tools expose read and write file helpers", () => {
  const tools = createAgentTools({ guard: { trusting: true }, onProject: () => {} });
  expect(tools.read_file).toBeDefined();
  expect(tools.search).toBeDefined();
  expect(tools.list_directory).toBeDefined();
  expect(tools.write_file).toBeDefined();
  expect(tools.edit_file).toBeDefined();
});
