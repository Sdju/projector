import { answerFormSource } from "./answer.ts";
import { autoClose, parseWidgetSource } from "./autoclose.ts";
import { compileScript, compileTemplate, loadCompiler } from "./compile.ts";
import { isWidgetName, projectWidgetEntries } from "./registry.ts";
import { splitMessage } from "./split.ts";
import type { ProjectWidgetDefinition } from "@ai-projector/core/modules/widget-catalog/index.ts";

/** Names of real tags in the template: `<` inside text, attributes or comments is not a tag. */
function templateTags(template: string): string[] {
  const names: string[] = [];
  let at = 0;
  while (at < template.length) {
    const open = template.indexOf("<", at);
    if (open < 0) break;
    if (template.startsWith("<!--", open)) {
      const close = template.indexOf("-->", open + 4);
      at = close < 0 ? template.length : close + 3;
      continue;
    }
    if (!/[A-Za-z/]/.test(template[open + 1] ?? "")) {
      at = open + 1;
      continue;
    }
    const end = tagEnd(template, open + 1);
    if (end < 0) break;
    const name = /^<\s*\/?\s*([A-Za-z][\w-]*)/.exec(template.slice(open, end))?.[1];
    if (name) names.push(name);
    at = end;
  }
  return names;
}

const LITERAL_TEXT = new Set(["code", "pre", "script", "style"]);

/** Text nodes of a template; code, pre and scripts render their contents literally. */
function templateText(template: string): string[] {
  const nodes: string[] = [];
  let literal = 0;
  let at = 0;
  while (at < template.length) {
    const open = template.indexOf("<", at);
    if (open < 0) {
      if (!literal) nodes.push(template.slice(at));
      break;
    }
    if (open > at && !literal) nodes.push(template.slice(at, open));
    if (template.startsWith("<!--", open)) {
      const close = template.indexOf("-->", open + 4);
      at = close < 0 ? template.length : close + 3;
      continue;
    }
    if (!/[A-Za-z/]/.test(template[open + 1] ?? "")) {
      if (!literal) nodes.push("<");
      at = open + 1;
      continue;
    }
    const end = tagEnd(template, open + 1);
    if (end < 0) {
      if (!literal) nodes.push(template.slice(open));
      break;
    }
    const raw = template.slice(open, end);
    const name = /^<\s*\/?\s*([A-Za-z][\w-]*)/.exec(raw)?.[1]?.toLowerCase();
    if (name && LITERAL_TEXT.has(name) && !/\/\s*>$/.test(raw)) {
      literal += /^<\s*\//.test(raw) ? -1 : 1;
      literal = Math.max(0, literal);
    }
    at = end;
  }
  return nodes;
}

export type ProblemKind = "compiler" | "markdown" | "component" | "unclosed" | "empty" | "script";

/** One visible problem the automatic check found; the doctor gets the whole list. */
export interface AnswerProblem {
  kind: ProblemKind;
  /** A heuristic the doctor may overrule with a `PROJECTOR-DOCTOR: VALID` reply. */
  soft: boolean;
  /** The widget whose markup failed, when the problem belongs to one. */
  widget?: string;
  /** The sentence sent to the doctor: a widget name is part of it. */
  message: string;
}

interface WidgetProblem {
  kind: ProblemKind;
  message: string;
}

/** The compiler is a fact; Markdown and an unknown name are guesses that may be stale. */
const SOFT: ReadonlySet<ProblemKind> = new Set<ProblemKind>(["markdown", "component"]);

function answerProblemOf(problem: WidgetProblem, widget?: string): AnswerProblem {
  return {
    kind: problem.kind,
    soft: SOFT.has(problem.kind),
    ...(widget ? { widget } : {}),
    message: widget ? `${widget}: ${problem.message}` : problem.message,
  };
}

/** Nothing here executes the widget: valid template and script syntax is enough to show it. */
async function widgetProblem(
  source: string,
  empty: string,
  projectId?: string,
): Promise<WidgetProblem | undefined> {
  await loadCompiler();
  const parsed = parseWidgetSource(source);
  if (parsed.scriptOpen) return { kind: "script", message: "Незакрытый <script>" };
  if (!parsed.template.trim()) return { kind: "empty", message: empty };
  const names = [...new Set(templateTags(parsed.template))];
  const unknown = names.find((name) => /^[A-Z]/.test(name) && !isWidgetName(name, projectId));
  if (unknown) return { kind: "component", message: `Неизвестный компонент ${unknown}` };
  try {
    if (parsed.script) compileScript(parsed.script);
    compileTemplate(parsed.template);
    // A project widget's own template is compiled when it mounts; check it here too, so the doctor
    // sees a broken definition before an answer becomes the composer form.
    for (const name of names.filter((item) => /^[A-Z]/.test(item))) {
      const entry = projectId ? projectWidgetEntries(projectId)[name] : undefined;
      const definition = entry?.definition as ProjectWidgetDefinition | undefined;
      if (definition?.script) compileScript(definition.script);
      if (definition?.template) compileTemplate(definition.template, { trusted: true });
    }
    return undefined;
  } catch (error) {
    return {
      kind: "compiler",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Every form problem; a form is checked for markup only, not for Markdown text. */
export async function formProblems(source: string, projectId?: string): Promise<AnswerProblem[]> {
  const problem = await widgetProblem(source, "Пустая форма", projectId);
  return problem ? [answerProblemOf(problem)] : [];
}

export async function formProblem(source: string, projectId?: string): Promise<string | undefined> {
  return (await formProblems(source, projectId))[0]?.message;
}

const MARKDOWN_TEXT =
  /(^|\n)\s{0,3}(#{1,6}\s+\S|[-*+]\s+\S|\d+\.\s+\S)|\*\*[^*\n]+\*\*|`[^`\n]+`|(^|\n)\s*\|?\s*:?-{3,}/;

/** Markdown in a Vue slot is rendered literally instead of becoming formatted content. */
function widgetMarkdownProblem(source: string): WidgetProblem | undefined {
  const { template } = parseWidgetSource(source);
  // Each text node is checked on its own: tags are not line breaks, and code renders literally.
  const markdown = templateText(template).some((text) => MARKDOWN_TEXT.test(text));
  return markdown
    ? {
        kind: "markdown",
        message: "Внутри виджета остался Markdown: он показывается как сломанный исходный текст",
      }
    : undefined;
}

/**
 * Every visible problem of a finished answer, not only the first one: the doctor sees the whole
 * list, and `soft` tells it which findings the heuristic may have invented.
 */
export async function answerProblems(source: string, projectId?: string): Promise<AnswerProblem[]> {
  const parts = splitMessage(source, {
    known: (name) => isWidgetName(name, projectId),
    streaming: false,
  });
  const found: AnswerProblem[] = [];
  for (const part of parts) {
    if (part.type === "widget") {
      const problem =
        (await widgetProblem(part.source, `Пустой виджет ${part.name}`, projectId)) ??
        widgetMarkdownProblem(part.source);
      if (problem) found.push(answerProblemOf(problem, part.name));
      continue;
    }
    if (part.type !== "markdown") continue;
    let fence = "";
    for (const line of part.text.split("\n")) {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark) {
        if (!fence) fence = mark;
        else if (mark[0] === fence[0] && mark.length >= fence.length) fence = "";
        continue;
      }
      const name = !fence && /^ {0,3}<([A-Z][A-Za-z0-9]*)(?=[\s/>]|$)/.exec(line)?.[1];
      if (name && isWidgetName(name, projectId)) {
        found.push({
          kind: "unclosed",
          soft: false,
          widget: name,
          message: `Незакрытый или неверно оформленный виджет ${name}`,
        });
        break;
      }
    }
  }
  return found
    .filter(
      (problem, index) => found.findIndex((other) => other.message === problem.message) === index,
    )
    .slice(0, 8);
}

/** The first problem as one sentence; kept for callers that only need a yes/no check. */
export async function answerProblem(
  source: string,
  projectId?: string,
): Promise<string | undefined> {
  return (await answerProblems(source, projectId))[0]?.message;
}

/** One diagnosis string for the doctor; capped like the request field on the server. */
export function formatProblems(problems: readonly AnswerProblem[]): string {
  return problems
    .map((problem) => problem.message)
    .join("\n")
    .slice(0, 2_000);
}

const DOCTOR_VALID = /^\s*PROJECTOR-DOCTOR\s*[:—–-]\s*(?:VALID|OK)\b[\s:—–*-]*(.*)$/i;

/** A model often wraps a repair in one fenced block; the verdict may be wrapped that way too. */
function unwrapFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```[^\n]*\n?([\s\S]*?)\n?```$/m.exec(trimmed);
  return (match?.[1] ?? trimmed).trim();
}

export interface DoctorVerdict {
  /** Why the doctor believes the automatic check is wrong; shown in the doctor mark. */
  reason: string;
}

/** The doctor's "the check is wrong" reply; absent when it returns a repair instead. */
export function doctorVerdict(text: string): DoctorVerdict | undefined {
  const lines = unwrapFence(text).split(/\r?\n/);
  // Models sometimes bold the marker or make it a heading; the verdict still counts.
  const head = (lines[0] ?? "").replace(/^[\s>*_#]+/, "");
  const match = DOCTOR_VALID.exec(head);
  if (!match) return undefined;
  const reason = [match[1] ?? "", ...lines.slice(1)]
    .join(" ")
    .replace(/^\s*(?:причина|reason)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return { reason: reason || "Разметка корректна: проверка ошиблась." };
}

/** Accept a bare answer or one fenced block, but never an empty doctor response. */
export function doctorAnswerSource(text: string): string | undefined {
  const fenced = /^```(?:markdown|md|text|vue|html)?\s*\n?([\s\S]*?)\n?```$/i.exec(text.trim());
  const candidate = (fenced?.[1] ?? text).trim();
  return candidate || undefined;
}

/** End of a tag, skipping `>` inside quoted attribute values. */
function tagEnd(text: string, from: number): number {
  let quote = "";
  for (let at = from; at < text.length; at++) {
    const char = text[at]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === ">") return at + 1;
  }
  return -1;
}

/** Drop repeated attributes from one opening tag, keeping the first one. */
function dedupeTag(tag: string): string {
  const name = /^<\s*([A-Za-z][\w-]*)/.exec(tag)?.[1];
  if (!name) return tag;
  const end = tag.length - 1;
  let at = tag.indexOf(name, 1) + name.length;
  let output = tag.slice(0, at);
  const seen = new Set<string>();
  while (at < end) {
    const gap = at;
    while (at < end && /\s/.test(tag[at]!)) at++;
    if (at >= end || tag[at] === "/") {
      output += tag.slice(gap);
      at = tag.length;
      break;
    }
    const start = at;
    while (at < end && !/[\s=/>]/.test(tag[at]!)) at++;
    const attribute = tag.slice(start, at);
    let stop = at;
    let after = at;
    while (after < end && /\s/.test(tag[after]!)) after++;
    if (tag[after] === "=") {
      after++;
      while (after < end && /\s/.test(tag[after]!)) after++;
      const quote = tag[after];
      if (quote === '"' || quote === "'" || quote === "`") {
        after++;
        while (after < end && tag[after] !== quote) after++;
        if (after < end) after++;
      } else {
        while (after < end && !/[\s>]/.test(tag[after]!)) after++;
      }
      stop = after;
    }
    if (!seen.has(attribute)) {
      seen.add(attribute);
      output += tag.slice(gap, stop);
    }
    at = stop;
  }
  return output + tag.slice(at);
}

/** Duplicate attributes are the common compiler error when a model repeats `name` or a binding. */
export function dedupeAttributes(text: string): string {
  let output = "";
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    if (open < 0) return output + text.slice(at);
    output += text.slice(at, open);
    if (text.startsWith("<!--", open)) {
      const close = text.indexOf("-->", open);
      if (close < 0) return output + text.slice(open);
      output += text.slice(open, close + 3);
      at = close + 3;
      continue;
    }
    const next = text[open + 1] ?? "";
    if (!/[A-Za-z]/.test(next)) {
      output += "<";
      at = open + 1;
      continue;
    }
    const end = tagEnd(text, open + 1);
    if (end < 0) return output + text.slice(open);
    output += dedupeTag(text.slice(open, end));
    at = end;
  }
  return output;
}

/**
 * Repair what can be repaired without a model: repeated attributes and incomplete closing tags.
 * The source is split first, so `<` inside a script or text is never treated as a tag.
 */
export function heuristicFormRepair(source: string): string {
  const parsed = parseWidgetSource(source);
  if (parsed.scriptOpen) return source;
  const template = autoClose(dedupeAttributes(parsed.template));
  if (!parsed.script) return template;
  return `<script>${parsed.script}</script>${template}`;
}

/** A doctor answer may be wrapped in prose or a fenced block; take the last answer-form block. */
export function doctorFormSource(text: string, projectId?: string): string | undefined {
  const fenced = [...text.matchAll(/```(?:vue|html)?\s*([\s\S]*?)```/gi)].at(-1);
  const candidate = (fenced?.[1] ?? text).trim();
  if (!candidate) return undefined;
  const parts = splitMessage(candidate, {
    known: (name) => isWidgetName(name, projectId),
    streaming: false,
  });
  const last = parts
    .filter((part) => part.type !== "script" && (part.type !== "markdown" || part.text.trim()))
    .at(-1);
  if (last?.type !== "widget") return undefined;
  return answerFormSource(candidate, projectId);
}
