<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";

const props = defineProps<{
  modelValue: string;
  disabled?: boolean;
  placeholder?: string;
  maxlength?: number;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const host = ref<HTMLElement>();
let view: EditorView | undefined;
let applyingExternal = false;
const languageCompartment = new Compartment();
const editableCompartment = new Compartment();

const highlight = HighlightStyle.define([
  { tag: t.comment, color: "var(--syntax-comment)", fontStyle: "italic" },
  {
    tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword],
    color: "var(--syntax-keyword)",
  },
  { tag: [t.operator, t.punctuation], color: "var(--syntax-punctuation)" },
  { tag: [t.string, t.attributeValue, t.regexp], color: "var(--syntax-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--syntax-number)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--syntax-type)" },
  { tag: [t.function(t.variableName), t.propertyName], color: "var(--syntax-function)" },
  { tag: [t.tagName, t.angleBracket], color: "var(--syntax-tag)" },
  { tag: t.attributeName, color: "var(--syntax-attribute)" },
]);

const theme = EditorView.theme({
  "&": {
    backgroundColor: "var(--bg-2)",
    color: "var(--text)",
    fontFamily: "var(--mono)",
    fontSize: "var(--fs-xs)",
    lineHeight: "1.55",
  },
  ".cm-scroller": {
    minHeight: "220px",
    maxHeight: "420px",
    overflow: "auto",
    fontFamily: "var(--mono)",
  },
  ".cm-content": {
    padding: "var(--sp-2) var(--sp-3)",
    caretColor: "var(--text)",
  },
  ".cm-line": {
    padding: "0",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--text)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection)",
  },
  ".cm-placeholder": {
    color: "var(--faint)",
  },
});

async function loadVueLanguage() {
  const desc =
    LanguageDescription.matchLanguageName(languages, "vue", true) ??
    LanguageDescription.matchLanguageName(languages, "html", true);
  if (!desc) return;
  const support = await desc.load();
  if (!view) return;
  view.dispatch({ effects: languageCompartment.reconfigure(support) });
}

onMounted(() => {
  if (!host.value) return;
  const state = EditorState.create({
    doc: props.modelValue,
    extensions: [
      history(),
      bracketMatching(),
      EditorView.lineWrapping,
      keymap.of([...defaultKeymap, ...historyKeymap]),
      theme,
      syntaxHighlighting(highlight),
      languageCompartment.of([]),
      editableCompartment.of(EditorView.editable.of(!props.disabled)),
      ...(props.placeholder ? [cmPlaceholder(props.placeholder)] : []),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || applyingExternal) return;
        let next = update.state.doc.toString();
        if (props.maxlength && next.length > props.maxlength) {
          next = next.slice(0, props.maxlength);
        }
        emit("update:modelValue", next);
      }),
    ],
  });
  view = new EditorView({ state, parent: host.value });
  void loadVueLanguage().catch(() => undefined);
});

watch(
  () => props.modelValue,
  (next) => {
    if (!view) return;
    const current = view.state.doc.toString();
    if (next === current) return;
    applyingExternal = true;
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: next },
      });
    } finally {
      applyingExternal = false;
    }
  },
);

watch(
  () => props.disabled,
  (disabled) => {
    if (!view) return;
    view.dispatch({ effects: editableCompartment.reconfigure(EditorView.editable.of(!disabled)) });
  },
);

onBeforeUnmount(() => {
  view?.destroy();
  view = undefined;
});
</script>

<template>
  <div ref="host" class="preset-code-editor" :class="{ disabled }" />
</template>

<style scoped>
.preset-code-editor {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
  background: var(--bg-2);
}
.preset-code-editor:focus-within {
  border-color: var(--line-strong);
}
.preset-code-editor.disabled {
  opacity: 0.65;
}
</style>
