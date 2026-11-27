import { realpath } from "node:fs/promises";
import type {
  GitCommitMessage,
  GitCommitResult,
  GitOverview,
} from "@ai-projector/core/modules/workspace/index.ts";
import { HttpError } from "../http/index.ts";
import { generateProviderText, quietChatModel } from "../providers/index.ts";
import { recordTaskSpend } from "../spend/index.ts";
import { git, projectGit, serializeGitWrite } from "./git.ts";
import { pathExcluded, validatePath } from "./paths.ts";

const MAX_COMMIT_MESSAGE = 32_768;
const MAX_DIFF_CHARS = 20_000;
const COMMIT_TIMEOUT = 60_000;

const COMMIT_PROMPT = `Ты пишешь краткое и точное сообщение коммита Git по предоставленному diff.

Правила:
- Верни только текст сообщения коммита, без markdown-блоков, кавычек и пояснений.
- Первая строка — суть изменений (до 72 символов, без точки в конце).
- Если изменений несколько и они существенны, добавь пустую строку и 2–4 коротких пункта с «- ».
- Подстрой язык и стиль под примеры последних коммитов репозитория, если они переданы; иначе пиши на русском.
- Описывай смысл изменений, а не перечисляй просто имена файлов.`;

const hasConflict = (change: GitOverview["changes"][number]) =>
  change.index === "U" ||
  change.worktree === "U" ||
  ["AA", "DD"].includes(change.index + change.worktree);

const isStaged = (change: GitOverview["changes"][number]) =>
  change.index !== " " && change.index !== "?";

function formatGitError(error: unknown, fallback: string): string {
  const details = error as { stderr?: unknown; stdout?: unknown };
  const raw = String(
    details?.stderr || details?.stdout || (error instanceof Error ? error.message : error),
  );
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8)
    .join("\n");
  return lines || fallback;
}

function cleanGeneratedMessage(text: string): string {
  let value = text.trim();
  const fenced = value.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
  if (fenced) value = fenced[1]!.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  )
    value = value.slice(1, -1).trim();
  return value;
}

export interface CommitInput {
  message: string;
  stageAll?: boolean;
  amend?: boolean;
}

/** Creates (or amends) a commit in the project repository; optionally stages all working changes first. */
export async function commitProjectGit(root: string, input: CommitInput): Promise<GitCommitResult> {
  const message = input.message.trim();
  if (!message) throw new HttpError(400, "Введите сообщение коммита");
  if (message.length > MAX_COMMIT_MESSAGE || message.includes("\0"))
    throw new HttpError(400, "Некорректное сообщение коммита");

  const base = await realpath(root);
  if (!(await projectGit(base)).available)
    throw new HttpError(409, "В этой папке нет Git-репозитория");
  return serializeGitWrite(base, async () => {
    let overview = await projectGit(base);
    if (!overview.available) throw new HttpError(409, "В этой папке нет Git-репозитория");
    if (overview.changes.some(hasConflict))
      throw new HttpError(409, "Сначала разрешите конфликт слияния");

    if (input.amend) {
      const hasHead = await git(base, ["rev-parse", "--verify", "HEAD"]).then(
        () => true,
        () => false,
      );
      if (!hasHead) throw new HttpError(409, "Нет коммита для дополнения");
    }

    if (input.stageAll) {
      const paths = overview.changes
        .filter((change) => change.worktree !== " ")
        .map((change) => change.path);
      for (const path of paths) {
        validatePath(path);
        if (!path || path.includes("\\") || (await pathExcluded(path)))
          throw new HttpError(403, `Недоступный путь Git: ${path}`);
      }
      if (paths.length) {
        await git(base, ["add", "--", ...paths]);
        overview = await projectGit(base);
      }
    }

    if (!input.amend && !overview.changes.some(isStaged))
      throw new HttpError(409, "Нет подготовленных изменений для коммита");

    const args = ["commit", ...(input.amend ? ["--amend"] : []), "-m", message];
    try {
      await git(base, args, { timeout: COMMIT_TIMEOUT });
    } catch (error) {
      throw new HttpError(409, formatGitError(error, "Не удалось создать коммит"));
    }

    const [hash, subject, nextOverview] = await Promise.all([
      git(base, ["rev-parse", "--short", "HEAD"]).then((value) => value.trim()),
      git(base, ["log", "-1", "--format=%s"]).then((value) => value.trim()),
      projectGit(base),
    ]);
    return { hash, subject, overview: nextOverview };
  });
}

/** Generates a commit message draft from staged changes (or all working changes when index is empty). */
export async function generateProjectCommitMessage(
  root: string,
  options: { stageAll?: boolean; signal?: AbortSignal } = {},
): Promise<GitCommitMessage> {
  const base = await realpath(root);
  const overview = await projectGit(base);
  if (!overview.available) throw new HttpError(409, "В этой папке нет Git-репозитория");
  if (!overview.changes.length) throw new HttpError(409, "Нет изменений для описания коммита");

  const hasStaged = overview.changes.some(isStaged);
  const staged = hasStaged && !options.stageAll;

  const recent = await git(base, ["log", "-5", "--format=%s"]).catch(() => "");
  const sections: string[] = [];
  if (recent.trim()) sections.push(`Последние коммиты:\n${recent.trim()}`);

  if (staged) {
    const [stat, diff] = await Promise.all([
      git(base, ["diff", "--cached", "--stat", "--", "."]).catch(() => ""),
      git(base, ["diff", "--cached", "--", "."]).catch(() => ""),
    ]);
    if (stat.trim()) sections.push(`Сводка (staged):\n${stat.trim()}`);
    if (diff.trim()) sections.push(`Diff (staged):\n${diff.slice(0, MAX_DIFF_CHARS)}`);
  } else {
    const [stagedStat, workStat, stagedDiff, workDiff] = await Promise.all([
      hasStaged ? git(base, ["diff", "--cached", "--stat", "--", "."]).catch(() => "") : "",
      git(base, ["diff", "--stat", "--", "."]).catch(() => ""),
      hasStaged ? git(base, ["diff", "--cached", "--", "."]).catch(() => "") : "",
      git(base, ["diff", "--", "."]).catch(() => ""),
    ]);
    const untracked = overview.changes
      .filter((change) => change.index === "?")
      .map((change) => change.path);
    const stat = [stagedStat.trim(), workStat.trim()].filter(Boolean).join("\n");
    if (stat) sections.push(`Сводка:\n${stat}`);
    if (untracked.length) sections.push(`Новые файлы:\n${untracked.slice(0, 50).join("\n")}`);
    const combinedDiff = [stagedDiff.trim(), workDiff.trim()].filter(Boolean).join("\n\n");
    if (combinedDiff) sections.push(`Diff:\n${combinedDiff.slice(0, MAX_DIFF_CHARS)}`);
  }

  const quiet = await quietChatModel(undefined, true);
  const result = await generateProviderText({
    model: quiet.model,
    system: COMMIT_PROMPT,
    prompt: sections.join("\n\n"),
    maxRetries: 0,
    maxOutputTokens: 300,
    abortSignal: options.signal,
  });
  recordTaskSpend("git-commit-message", result.usage, quiet.price, {
    provider: quiet.provider,
    model: quiet.name,
  });
  const message = cleanGeneratedMessage(result.text);
  if (!message) throw new HttpError(502, "Модель вернула пустое сообщение коммита");
  return { message, staged };
}
