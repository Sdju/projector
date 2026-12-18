import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";

export type SkillSource = "user" | "project" | "system";

/** A skill (a folder with `SKILL.md`) or a prompt command (`commands/<name>.md` or `commands/<folder>/<name>.md`) the agent can use. */
export interface Skill {
  name: string;
  description: string;
  hint?: string;
  source: SkillSource;
  /** `skill` is loaded by the agent when its description fits; `command` is typed by the user. */
  kind: "skill" | "command";
  /** Text without the frontmatter. */
  body: string;
  /** The folder of a skill: files next to `SKILL.md` that its text mentions. */
  directory?: string;
  /** The readable markdown file (`SKILL.md` or the command's `.md`). */
  file?: string;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const BODY_CHARS = 30_000;
/** How many user and project skills the prompt lists, and how much of each description. */
const LISTED = 40;
const DESCRIPTION_CHARS = 240;

const userRoot = () => join(dataDir(), "agent");
/** Skills shipped with Projector: skill folders sit in this directory as they are, also in the packaged app. */
const systemRoot = fileURLToPath(new URL("../agents/projector/system-skills", import.meta.url));

interface SourceRoot {
  dir: string;
  source: SkillSource;
  /** The folder itself holds skill folders and has no `commands/` beside them. */
  flat?: boolean;
  /** Holds only `skills/`, not `commands/` (the Agent Skills `.agents/` convention). */
  skillsOnly?: boolean;
}

/** Where skills and commands are looked up: the user's own beats a repository's, the built-in ones go last. */
function roots(cwd?: string): SourceRoot[] {
  return [
    { dir: userRoot(), source: "user" },
    ...(cwd
      ? [
          { dir: join(cwd, ".projector"), source: "project" as const },
          { dir: join(cwd, ".claude"), source: "project" as const },
          // The Agent Skills convention several external agents read on their own.
          { dir: join(cwd, ".agents"), source: "project" as const, skillsOnly: true },
        ]
      : []),
    { dir: systemRoot, source: "system", flat: true },
  ];
}

/** `---` front matter with flat `key: value` lines, as Claude Code's skills use. */
export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  const meta: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (pair) meta[pair[1]!.toLowerCase()] = pair[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { meta, body: text.slice(match[0].length).trim() };
}

async function entries(dir: string) {
  try {
    const items = await readdir(dir, { withFileTypes: true });
    return items.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** A real directory, not a symlink resolving to one. */
async function realDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

function describe(meta: Record<string, string>, body: string, fallback: string): string {
  const line = body.split("\n").find((item) => item.trim() && !item.startsWith("#"));
  return (meta.description || line || fallback).trim().slice(0, DESCRIPTION_CHARS);
}

interface CommandFile {
  /** Nested folders become a colon-separated namespace: `git/review.md` is `git:review`. */
  name: string;
  file: string;
}

/** Walks `commands/` recursively. Symlinks are neither files nor directories here, so they are skipped. */
async function commandFiles(
  dir: string,
  namespace: readonly string[] = [],
): Promise<CommandFile[]> {
  const found: CommandFile[] = [];
  for (const entry of await entries(dir)) {
    if (entry.isDirectory()) {
      if (!NAME.test(entry.name)) continue;
      found.push(...(await commandFiles(join(dir, entry.name), [...namespace, entry.name])));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const name = entry.name.slice(0, -3);
    if (!NAME.test(name)) continue;
    found.push({
      name: [...namespace, name].join(":"),
      file: join(dir, entry.name),
    });
  }
  return found;
}

async function skillsIn(root: SourceRoot): Promise<Skill[]> {
  const found: Skill[] = [];
  const base = root.flat ? root.dir : join(root.dir, "skills");
  for (const entry of await entries(base)) {
    if (!entry.isDirectory() || !NAME.test(entry.name)) continue;
    const file = join(base, entry.name, "SKILL.md");
    const raw = await readText(file);
    if (!raw) continue;
    const { meta, body } = parseFrontmatter(raw);
    const name = NAME.test(meta.name ?? "") ? meta.name! : entry.name;
    found.push({
      name,
      description: describe(meta, body, name),
      hint: meta["argument-hint"],
      source: root.source,
      kind: "skill",
      body: body.slice(0, BODY_CHARS),
      directory: join(base, entry.name),
      file,
    });
  }
  if (root.flat || root.skillsOnly) return found;
  const commandsDir = join(root.dir, "commands");
  if (!(await realDirectory(commandsDir))) return found;
  for (const { name, file } of await commandFiles(commandsDir)) {
    const raw = await readText(file);
    if (!raw) continue;
    const { meta, body } = parseFrontmatter(raw);
    found.push({
      name,
      description: describe(meta, body, name),
      hint: meta["argument-hint"],
      source: root.source,
      kind: "command",
      body: body.slice(0, BODY_CHARS),
      file,
    });
  }
  return found;
}

/** Everything available in the project: skills and commands, the user's first, then `.projector`, `.claude`, `.agents`, built-in. */
export async function listSkills(cwd?: string): Promise<Skill[]> {
  const all = (await Promise.all(roots(cwd).map((root) => skillsIn(root)))).flat();
  const seen = new Set<string>();
  return all.filter((item) => {
    const key = `${item.kind}:${item.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The skills named in prompts: built-ins are few and replace base prompt text, so they are never
 * cut by the user's list; user and project skills fill the remaining slots.
 */
function promptSkills(skills: readonly Skill[]): Skill[] {
  const listed = skills.filter((item) => item.kind === "skill");
  const builtin = listed.filter((item) => item.source === "system");
  const own = listed.filter((item) => item.source !== "system").slice(0, LISTED);
  return [...builtin, ...own];
}

/**
 * The skills of this project as name, file and description, for an external agent that reads
 * files itself. Commands stay out: a user types those, an agent cannot invoke them.
 */
export function sharedSkillsText(skills: readonly Skill[]): string {
  const listed = promptSkills(skills);
  if (!listed.length) return "";
  const rows = listed.map(
    (item) =>
      `- ${item.name}: ${item.file ?? join(item.directory ?? "", "SKILL.md")} — ${item.description}`,
  );
  return `Навыки Projector в этом проекте (прочитай SKILL.md, когда описание подходит задаче):\n${rows.join("\n")}`;
}

/** `sharedSkillsText` for the skills Projector finds in a project. */
export async function sharedSkillsTextFor(cwd?: string): Promise<string> {
  return sharedSkillsText(await listSkills(cwd));
}

/** Keeps the role's own selection; an omitted list keeps everything, `[]` keeps nothing. */
export function skillsForRole(skills: readonly Skill[], names?: readonly string[]): Skill[] {
  if (names === undefined) return [...skills];
  const wanted = new Set(names);
  return skills.filter((skill) => wanted.has(skill.name));
}

/** The part of the system prompt that names the skills; their text is read on demand by `use_skill`. */
export function skillsSection(skills: Skill[]): string {
  const shown = promptSkills(skills);
  if (!shown.length) return "";
  return `\n\nНавыки (use_skill с именем загружает инструкцию; делай это, когда описание подходит задаче пользователя):\n${shown.map((item) => `- ${item.name}: ${item.description}`).join("\n")}`;
}

/**
 * `/name arguments` typed by the user becomes the command's text, or a request to use the skill.
 * Anything else, including unknown names, goes to the model as written.
 */
export function expandSlash(message: string, skills: Skill[]): string {
  const match =
    /^\/([A-Za-z0-9][A-Za-z0-9_-]*(?::[A-Za-z0-9][A-Za-z0-9_-]*)*)(?:\s+([\s\S]*))?$/.exec(
      message.trim(),
    );
  if (!match) return message;
  const args = (match[2] ?? "").trim();
  const found =
    skills.find((item) => item.kind === "command" && item.name === match[1]) ??
    skills.find((item) => item.kind === "skill" && item.name === match[1]);
  if (!found) return message;
  if (found.kind === "skill")
    return `Используй навык «${found.name}» (use_skill).${args ? `\n\n${args}` : ""}`;
  if (/\$ARGUMENTS/.test(found.body)) return found.body.replace(/\$ARGUMENTS/g, args);
  return args ? `${found.body}\n\n${args}` : found.body;
}

export function findSkill(skills: Skill[], name: string): Skill | undefined {
  return skills.find((item) => item.kind === "skill" && item.name === name);
}

/** Where the user's and a project's skills go, for the settings page. */
export const skillFolders = (cwd?: string) =>
  roots(cwd).map((root) => ({ source: root.source, path: root.dir }));
