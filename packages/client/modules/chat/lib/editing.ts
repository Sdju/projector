import {
  ChangeSet,
  EditorSelection,
  EditorState,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { insertChip, putChip } from "./chips.ts";
import {
  chipKey,
  chipText,
  composeMessageParts,
  messageText,
  referencedMessageParts,
} from "@ai-projector/core/modules/agent-message/index.ts";
import type { MessageChip, MessagePart } from "../../agent-core/index.ts";

/** Inserts chips one after another at `at`, leaving a separating space after each. */
export function insertDropped(target: EditorView, chips: MessageChip[], at: number) {
  let position = at;
  for (const chip of chips) {
    insertChip(target, position, position, chip);
    position += chipText(chip).length + 1;
  }
}

export function insertChips(target: EditorView, chips: MessageChip[]) {
  insertDropped(target, chips, target.state.selection.main.head);
  target.focus();
}

/** Appends chips after the whole draft, with a separating space when the text ends with a word. */
export function appendChips(target: EditorView, chips: MessageChip[]) {
  let position = target.state.doc.length;
  const text = target.state.doc.toString();
  if (text && !/\s$/.test(text)) {
    target.dispatch({
      changes: { from: position, insert: " " },
      selection: EditorSelection.cursor(position + 1),
    });
    position += 1;
  }
  insertDropped(target, chips, position);
  target.focus();
}

/** Appends selected text after the whole draft, separated by a blank line. */
export function appendText(target: EditorView, value: string) {
  const text = value.trim();
  if (!text) return;
  const current = target.state.doc.toString();
  const separator = !current
    ? ""
    : current.endsWith("\n\n")
      ? ""
      : current.endsWith("\n")
        ? "\n"
        : "\n\n";
  const at = target.state.doc.length;
  target.dispatch({
    changes: { from: at, insert: separator + text },
    selection: EditorSelection.cursor(at + separator.length + text.length),
    userEvent: "input.paste",
  });
  target.focus();
}

/** Inserts a quote at the cursor, separated from the text around it by a blank line. */
export function insertQuote(target: EditorView, value: string) {
  const text = value.trim();
  if (!text) return;
  const { from, to } = target.state.selection.main;
  const before = target.state.doc.sliceString(0, from);
  const after = target.state.doc.sliceString(to);
  const prefix = !before
    ? ""
    : before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const suffix = !after
    ? "\n\n"
    : after.startsWith("\n\n")
      ? ""
      : after.startsWith("\n")
        ? "\n"
        : "\n\n";
  const insert = prefix + text + suffix;
  target.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + prefix.length + text.length + suffix.length),
    userEvent: "input.paste",
  });
  target.focus();
}

export type DictationRange = { from: number; to: number; valid: boolean };

export function mapDictationRange(
  previous: DictationRange,
  changes: Transaction["changes"],
): DictationRange {
  let valid = previous.valid;
  changes.iterChanges((from, to) => {
    if (from <= previous.to && to >= previous.from) valid = false;
  });
  return { from: changes.mapPos(previous.from), to: changes.mapPos(previous.to), valid };
}

export function insertDictationText(
  target: EditorView,
  value: string,
  range: DictationRange | undefined,
) {
  const text = value.trim();
  if (!text) return;
  const selection = target.state.selection.main;
  const span = range?.valid ? range : { from: selection.from, to: selection.to };
  const before = target.state.doc.sliceString(Math.max(0, span.from - 1), span.from);
  const after = target.state.doc.sliceString(span.to, span.to + 1);
  const insert = `${before && !/\s/.test(before) ? " " : ""}${text}${after && !/\s/.test(after) ? " " : ""}`;
  target.dispatch({
    changes: { from: span.from, to: span.to, insert },
    selection: EditorSelection.cursor(span.from + insert.length),
    userEvent: "input.paste",
  });
  target.focus();
}

export function inputContentAttributes(options: {
  multiline?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  ariaLabelledby?: string;
  ariaDescribedby?: string;
  ariaRequired?: boolean;
}): Record<string, string> {
  return {
    spellcheck: "true",
    "aria-multiline": options.multiline ? "true" : "false",
    ...(options.ariaLabelledby
      ? { "aria-labelledby": options.ariaLabelledby }
      : { "aria-label": options.ariaLabel ?? "Сообщение агенту" }),
    ...(options.ariaDescribedby ? { "aria-describedby": options.ariaDescribedby } : {}),
    ...(options.ariaRequired ? { "aria-required": "true" } : {}),
    ...(options.disabled ? { "aria-disabled": "true" } : {}),
  };
}

export const editableExtension = (disabled: boolean): Extension => [
  EditorState.readOnly.of(disabled),
  EditorView.editable.of(!disabled),
];

export function singleLineFilter(isMultiline: () => boolean): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (isMultiline() || !tr.docChanged) return tr;
    const specs: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
      const text = inserted.toString();
      if (inserted.lines <= 1 && !text.includes("\r")) return;
      for (const m of text.matchAll(/\r\n|\r|\n/g))
        specs.push({ from: fromB + m.index!, to: fromB + m.index! + m[0].length, insert: " " });
    });
    if (!specs.length) return tr;
    const norm = ChangeSet.of(specs, tr.newDoc.length);
    return {
      changes: tr.changes.compose(norm),
      selection: tr.selection?.map(norm),
      effects: tr.effects.map((e) =>
        e.is(putChip)
          ? putChip.of({ ...e.value, from: norm.mapPos(e.value.from), to: norm.mapPos(e.value.to) })
          : e,
      ),
      userEvent: tr.annotation(Transaction.userEvent),
    };
  });
}

const partsEqual = (a: readonly MessagePart[], b: readonly MessagePart[]) =>
  a.length === b.length &&
  a.every((p, i) => {
    const q = b[i]!;
    return p.type === "text" || q.type === "text"
      ? p.type === "text" && q.type === "text" && p.text === q.text
      : chipKey(p) === chipKey(q);
  });

/** Returns replacement editor content on external `v-model:parts` changes, or `undefined` if unchanged. */
export function resolveExternalParts(
  current: readonly MessagePart[],
  next: readonly MessagePart[],
  draft: string,
): readonly MessagePart[] | undefined {
  if (!next.length)
    return current.some((p) => p.type !== "text")
      ? draft
        ? [{ type: "text", text: draft }]
        : []
      : undefined;
  if (partsEqual(current, next) || !next.some((p) => p.type !== "text")) return undefined;
  const desired =
    messageText(next).trim() === draft.trim()
      ? next
      : next.every((p) => p.type !== "text") &&
          referencedMessageParts(draft, next)?.length === next.length
        ? composeMessageParts(draft, next)
        : undefined;
  return desired && !partsEqual(current, desired) ? desired : undefined;
}
