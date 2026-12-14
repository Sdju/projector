import { readFileSync } from "node:fs";
import { join } from "node:path";
import { os } from "@ai-projector/core/modules/os/index.ts";
import type { AcpNotice } from "../acp/index.ts";

const MODEL_CHANGE = /recorded with model `([^`]+)` but is resuming with `([^`]+)`/;
const DEPRECATED = /^`([^`]+)` is deprecated\. Use `([^`]+)` instead\./;
const FEATURE = /^\[features\]\.([\w-]+)$/;

function codexConfigPath(): string {
  return join(process.env.CODEX_HOME || join(os.homeDirectory(), ".codex"), "config.toml");
}

function shownPath(path: string): string {
  const home = os.homeDirectory();
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** The `[features]` table of a Codex config: the keys set there, as written. */
function configFeatures(path: string): Map<string, string> | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const features = new Map<string, string>();
  let inside = false;
  for (const line of text.split("\n")) {
    const table = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line);
    if (table) {
      inside = table[1]!.trim() === "features";
      continue;
    }
    const entry = inside && /^\s*([\w-]+)\s*=\s*([^#]*?)\s*(#.*)?$/.exec(line);
    if (entry) features.set(entry[1]!, entry[2]!);
  }
  return features;
}

/**
 * Codex words a deprecated flag for its CLI (`--enable …`) and does not say which file holds it.
 * In the chat the notice names the config and the one edit that fixes it.
 */
function deprecatedFeature(old: string, next: string, path: string): AcpNotice {
  const where = shownPath(path);
  const features = configFeatures(path);
  const title = `Устаревший параметр [features].${old} в конфиге`;
  if (!features?.has(old))
    return {
      severity: "warning",
      title,
      description: `Замените [features].${old} на [features].${next} в config.toml Codex: ${where} или .codex/config.toml проекта.`,
    };
  const value = features.get(old)!;
  return {
    severity: "warning",
    title,
    description: features.has(next)
      ? `[features].${next} уже задан в ${where}: удалите строку «${old} = ${value}» из секции [features].`
      : `В ${where} в секции [features] замените строку «${old} = ${value}» на «${next} = ${value}».`,
  };
}

/**
 * Codex notices as the chat shows them; `model` is the model the turn really runs on.
 *
 * Codex resumes a thread with the model of its own config and warns when that differs from the
 * model the thread was recorded with; the chat's chosen model is applied only after that. The
 * warning holds only if the turn really runs on another model, and then names that one.
 */
export function codexNotice(
  notice: AcpNotice,
  model: string,
  configPath = codexConfigPath(),
): AcpNotice | undefined {
  const change = MODEL_CHANGE.exec(notice.title);
  if (change) {
    const recorded = change[1]!;
    const current = model.replace(/\[[^\]]*\]$/, "") || change[2]!;
    if (current === recorded) return undefined;
    return {
      severity: "warning",
      title: `Сессия начата на модели ${recorded}, продолжается на ${current}`,
      description: "Смена модели посреди сессии может ухудшить ответы Codex.",
    };
  }
  const deprecated = DEPRECATED.exec(notice.title);
  if (deprecated) {
    const old = FEATURE.exec(deprecated[1]!);
    const next = FEATURE.exec(deprecated[2]!);
    if (old && next) return deprecatedFeature(old[1]!, next[1]!, configPath);
    return {
      severity: notice.severity,
      title: `Устаревший параметр ${deprecated[1]} в конфиге`,
      description: `Замените его на ${deprecated[2]} в ${shownPath(configPath)}.`,
    };
  }
  return notice;
}
