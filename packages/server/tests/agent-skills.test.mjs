import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  expandSlash,
  findSkill,
  listSkills,
  parseFrontmatter,
  sharedSkillsText,
  skillsSection,
} from "../modules/agents/projector/modules/tools/projector-skills.ts";
import { buildSystemPrompt } from "../modules/agents/projector/modules/context/prompts.ts";
import { projectorBackend } from "../modules/agents/projector/index.ts";

let previous;
let data;
let project;
beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  data = await mkdtemp(join(tmpdir(), "projector-skills-"));
  process.env.XDG_DATA_HOME = data;
  project = await mkdtemp(join(tmpdir(), "projector-skills-project-"));
});
afterEach(() => {
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
});

const put = async (root, path, text) => {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
};

describe("agent skills and commands", () => {
  it("reads the front matter and the body", () => {
    expect(parseFrontmatter('---\nname: x\ndescription: "Для релиза"\n---\n\nТекст\n')).toEqual({
      meta: { name: "x", description: "Для релиза" },
      body: "Текст",
    });
    expect(parseFrontmatter("Без шапки")).toEqual({ meta: {}, body: "Без шапки" });
  });

  it("collects skills and commands, the user's winning over the project's", async () => {
    const own = join(data, "projector", "agent");
    await put(own, "skills/release/SKILL.md", "---\ndescription: Выпуск версии\n---\nШаги выпуска");
    await put(project, ".projector/skills/release/SKILL.md", "Чужой релиз");
    await put(project, ".claude/skills/lint/SKILL.md", "# Заголовок\nЧистит код линтером");
    await put(
      project,
      ".projector/commands/review.md",
      "---\nargument-hint: <ветка>\n---\nПроверь $ARGUMENTS",
    );
    await put(project, ".projector/skills/bad name/SKILL.md", "не попадёт");
    await put(
      project,
      ".agents/skills/shared/SKILL.md",
      "---\ndescription: Общий навык\n---\nТекст",
    );
    await put(project, ".agents/commands/ignored.md", "Команды из .agents не читаются");
    const skills = await listSkills(project);
    expect(
      skills
        .filter((item) => item.source !== "system")
        .map((item) => `${item.source}:${item.kind}:${item.name}`)
        .sort(),
    ).toEqual([
      "project:command:review",
      "project:skill:lint",
      "project:skill:shared",
      "user:skill:release",
    ]);
    expect(findSkill(skills, "release").body).toBe("Шаги выпуска");
    expect(skills.find((item) => item.name === "lint").description).toBe("Чистит код линтером");
    expect(skills.find((item) => item.name === "shared")?.description).toBe("Общий навык");
    const shared = sharedSkillsText(skills);
    expect(shared).toContain("- shared:");
    expect(shared.replaceAll("\\", "/")).toContain(".agents/skills/shared/SKILL.md");
    expect(shared).not.toContain("- review:");
    expect(skillsSection(skills)).toContain("- release: Выпуск версии");
    expect(skillsSection(skills)).not.toContain("- review:");
    expect(skillsSection([])).toBe("");
  });

  it("discovers nested command folders as colon-separated names", async () => {
    await put(
      project,
      ".projector/commands/git/review.md",
      "---\ndescription: Ревью ветки\nargument-hint: <ветка>\n---\nПроверь $ARGUMENTS",
    );
    await put(project, ".projector/commands/ops/db/backup.md", "Сделай бэкап");
    await put(project, ".projector/commands/plain.md", "Плоская команда");
    await put(project, ".projector/commands/bad name/review.md", "не попадёт");
    await put(project, ".projector/commands/bad.md/ignored.txt", "не команда");
    const commands = (await listSkills(project)).filter(
      (item) => item.source === "project" && item.kind === "command",
    );
    expect(commands.map((item) => item.name).sort()).toEqual([
      "git:review",
      "ops:db:backup",
      "plain",
    ]);
    const review = commands.find((item) => item.name === "git:review");
    expect(review).toMatchObject({
      kind: "command",
      description: "Ревью ветки",
      hint: "<ветка>",
      body: "Проверь $ARGUMENTS",
    });
    expect(review.file.replaceAll("\\", "/")).toContain(".projector/commands/git/review.md");
    expect(commands.find((item) => item.name === "ops:db:backup")?.description).toBe(
      "Сделай бэкап",
    );
  });

  it("expands nested commands with arguments and keeps flat names and skills working", async () => {
    await put(project, ".projector/commands/git/review.md", "Проверь $ARGUMENTS и $ARGUMENTS");
    await put(project, ".projector/commands/plain/task.md", "Сделай задачу");
    await put(project, ".projector/commands/review.md", "Обычное ревью $ARGUMENTS");
    await put(project, ".projector/skills/git/SKILL.md", "Навык git");
    const skills = await listSkills(project);
    expect(expandSlash("/git:review ветка main", skills)).toBe("Проверь ветка main и ветка main");
    expect(expandSlash("/plain:task подробно", skills)).toBe("Сделай задачу\n\nподробно");
    expect(expandSlash("/review ветка main", skills)).toBe("Обычное ревью ветка main");
    expect(expandSlash("/git ветка", skills)).toContain("навык «git»");
    expect(expandSlash("/git:unknown", skills)).toBe("/git:unknown");
  });

  it("keeps source precedence for nested commands and collisions", async () => {
    const own = join(data, "projector", "agent");
    await put(own, "commands/git/review.md", "Личная команда");
    await put(project, ".projector/commands/git/review.md", "Команда .projector");
    await put(project, ".claude/commands/git/review.md", "Команда .claude");
    await put(project, ".projector/commands/ops/deploy.md", "Деплой .projector");
    await put(project, ".claude/commands/ops/deploy.md", "Деплой .claude");
    await put(project, ".projector/commands/review.md", "Плоская");
    const commands = (await listSkills(project)).filter((item) => item.kind === "command");
    expect(commands.filter((item) => item.name === "git:review")).toMatchObject([
      { source: "user", body: "Личная команда" },
    ]);
    expect(commands.filter((item) => item.name === "ops:deploy")).toMatchObject([
      { source: "project", body: "Деплой .projector" },
    ]);
    expect(commands.find((item) => item.name === "review")?.body).toBe("Плоская");
  });

  it("offers nested commands for slash autocomplete", async () => {
    await put(
      project,
      ".projector/commands/git/review.md",
      "---\ndescription: Ревью ветки\nargument-hint: <ветка>\n---\nтекст",
    );
    await put(project, ".projector/commands/review.md", "---\ndescription: Обзор\n---\nтекст");
    const commands = await projectorBackend.commands(project);
    expect(commands.find((item) => item.name === "git:review")).toEqual({
      name: "git:review",
      description: "Ревью ветки",
      hint: "<ветка>",
    });
    expect(commands.find((item) => item.name === "review")?.description).toBe("Обзор");
  });

  it("skips symlinks while walking nested command folders", async () => {
    const outside = await mkdtemp(join(tmpdir(), "projector-skills-outside-"));
    try {
      await put(outside, "secret.md", "Не читать");
      const commands = join(project, ".projector", "commands");
      await mkdir(commands, { recursive: true });
      await symlink(join(outside, "secret.md"), join(commands, "leak.md"));
      await symlink(outside, join(commands, "linked"));
      await symlink(commands, join(commands, "loop"));
      await mkdir(join(project, ".claude"), { recursive: true });
      await symlink(outside, join(project, ".claude", "commands"));
      expect(
        (await listSkills(project)).filter(
          (item) => item.source === "project" && item.kind === "command",
        ),
      ).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("ships built-in skills, and the user's own skill wins over one", async () => {
    const skills = await listSkills(project);
    const builtin = skills.filter((item) => item.source === "system");
    expect(builtin.map((item) => item.name)).toEqual([
      "add-projects",
      "agent-jobs",
      "agent-management",
      "agent-roles",
      "docker",
      "github-ci",
      "network-gateway",
      "plugins",
      "widgets",
    ]);
    expect(builtin.find((item) => item.name === "add-projects")?.body).toContain("find_projects");
    expect(builtin.find((item) => item.name === "agent-jobs")?.body).toContain(
      "ide.agent.job.start",
    );

    await put(join(data, "projector", "agent"), "skills/add-projects/SKILL.md", "Мой вариант");
    const overridden = await listSkills(project);
    expect(
      overridden.filter((item) => item.name === "add-projects").map((item) => item.source),
    ).toEqual(["user"]);
  });

  it("keeps built-in skills in the prompt when user skills fill the list", async () => {
    for (let index = 0; index < 45; index++)
      await put(
        join(data, "projector", "agent"),
        `skills/own-${index}/SKILL.md`,
        `---\ndescription: Свой ${index}\n---\nТекст`,
      );
    const section = skillsSection(await listSkills(project));
    expect(section).toContain("- add-projects:");
    expect(section).toContain("- agent-jobs:");
    expect(section.split("\n").filter((line) => line.startsWith("- own-")).length).toBe(40);
  });

  it("leaves the extracted instructions out of the base prompt", () => {
    const base = buildSystemPrompt("");
    expect(base).not.toContain("Добавление приложений");
    expect(base).not.toContain("ide.agent.job.worktree");
    expect(base).not.toContain("ide.openai.gateway.set");
    expect(base).not.toContain("ide.docker.*");
  });

  it("expands /command and /skill, and leaves the rest as typed", async () => {
    await put(project, ".projector/commands/review.md", "Проверь $ARGUMENTS и скажи итог");
    await put(project, ".projector/commands/plain.md", "Сделай обзор");
    await put(project, ".projector/skills/release/SKILL.md", "Шаги");
    const skills = await listSkills(project);
    expect(expandSlash("/review ветку main", skills)).toBe("Проверь ветку main и скажи итог");
    expect(expandSlash("/plain", skills)).toBe("Сделай обзор");
    expect(expandSlash("/plain подробно", skills)).toBe("Сделай обзор\n\nподробно");
    expect(expandSlash("/release 1.2", skills)).toContain("навык «release»");
    expect(expandSlash("/unknown x", skills)).toBe("/unknown x");
    expect(expandSlash("обычный /review текст", skills)).toBe("обычный /review текст");
  });

  it("offers them as the slash commands of the agent", async () => {
    await put(project, ".projector/commands/review.md", "---\ndescription: Ревью\n---\nтекст");
    const names = (await projectorBackend.commands(project)).map((item) => item.name);
    expect(names).toEqual([
      "compact",
      "review",
      "add-projects",
      "agent-jobs",
      "agent-management",
      "agent-roles",
      "docker",
      "github-ci",
      "network-gateway",
      "plugins",
      "widgets",
    ]);
  });
});
