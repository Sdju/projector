<script setup lang="ts">
import { computed, ref, useId, nextTick } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { commandArgs, useCommandScope } from "../../common/utilities/commands.ts";
import { newId } from "../../common/utilities/new-id.ts";
import UiButton from "../../common/ui/UiButton.vue";

const props = defineProps<{
  doc: CanvasDocument;
  projectId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const draft = ref<{ id?: string; original: string; text: string }>();
const busy = ref(false);
const input = ref<HTMLTextAreaElement>();
const error = ref("");
const { scope, run } = useCommandScope("canvas:" + useId(), () => ({
  surface: "canvas",
  projectId: props.projectId,
  canvasId: props.doc.id,
}));
const conflict = computed(() => {
  const state = draft.value;
  if (!state?.id) return false;
  const block = props.doc.blocks.find((item) => item.id === state.id);
  return block?.type !== "text" || block.text !== state.original;
});
scope.registerCommand({
  id: "ide.canvas.text.edit",
  title: "Изменить текст Canvas",
  description:
    "Открывает черновик текстового блока по blockId. Без blockId добавляет текст в конце документа.",
  arguments: { blockId: "ID текстового блока (необязательно)" },
  run(value) {
    if (draft.value || props.doc.archived) throw new Error("Редактор недоступен");
    const { blockId } = commandArgs(value);
    const block = props.doc.blocks.find((item) => item.id === blockId);
    if (blockId !== undefined && block?.type !== "text")
      throw new Error("Текстовый блок не найден");
    const original = block?.type === "text" ? block.text : "";
    draft.value = { id: block?.id, original, text: original };
    void nextTick(() => input.value?.focus());
  },
});
scope.registerCommand({
  id: "ide.canvas.text.cancel",
  title: "Отменить ввод",
  description: "Закрывает черновик Canvas без записи.",
  run() {
    if (!busy.value) {
      draft.value = undefined;
      error.value = "";
    }
  },
});
async function save() {
  const state = draft.value;
  if (!state || busy.value || props.doc.archived || !state.text.trim()) return;
  const id = conflict.value ? newId() : (state.id ?? newId());
  busy.value = true;
  error.value = "";
  try {
    await props.execute("ide.canvas.patch", {
      canvasId: props.doc.id,
      baseRevision: props.doc.revision,
      upsert: [{ id, type: "text", text: state.text }],
    });
    draft.value = undefined;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    await props.execute("ide.canvas.read", { canvasId: props.doc.id }).catch(() => {});
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <slot :edit="(blockId: string) => run('ide.canvas.text.edit', { blockId })" :editing="!!draft" />
  <form v-if="draft" @submit.prevent="save">
    <label
      >{{ draft.id ? "Редактирование текста" : "Новый текстовый блок" }}
      <textarea
        ref="input"
        v-model="draft.text"
        rows="5"
        maxlength="64000"
        :disabled="busy"
        @keydown.stop
      />
    </label>
    <p v-if="doc.archived">Документ в архиве. Для записи восстановите его через каталог.</p>
    <p v-else-if="conflict" role="alert">
      Блок изменён или удалён в другой версии. Черновик можно добавить отдельным блоком.
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div>
      <UiButton
        type="submit"
        appearance="solid"
        data-command="ide.canvas.patch"
        :busy="busy"
        :disabled="doc.archived || !draft.text.trim()"
        >{{ conflict ? "Сохранить копию" : "Сохранить" }}</UiButton
      >
      <UiButton
        data-command="ide.canvas.text.cancel"
        :disabled="busy"
        @click="run('ide.canvas.text.cancel')"
        >Отмена</UiButton
      >
    </div>
  </form>
  <UiButton
    v-else-if="!doc.archived"
    class="add"
    data-command="ide.canvas.text.edit"
    @click="run('ide.canvas.text.edit')"
    >Добавить текст</UiButton
  >
</template>
<style scoped>
form,
label {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
}
textarea {
  font: inherit;
  line-height: 1.5;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 8px;
  resize: vertical;
  min-width: 0;
  padding: var(--sp-3);
}
div {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.add {
  justify-self: start;
}
p {
  margin: 0;
}
</style>
