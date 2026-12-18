<script setup lang="ts">
import UiHint from "../UiHint/index.ts";
import UiMessage from "../UiMessage/index.ts";
import UiHeading from "../UiHeading/index.ts";
import UiControl from "../UiControl/index.ts";
import type { UiControlHandle } from "../UiControl/index.ts";
import { nextTick, ref, useId } from "vue";
import UiButton from "../UiButton/index.ts";
import UiDialog from "../UiDialog/index.ts";
import UiDialogActions from "../UiDialogActions/index.ts";
const emit = defineEmits<{ submit: [value: string]; cancel: [] }>();
const titleId = useId();
const inputId = useId();
const dialog = ref<InstanceType<typeof UiDialog>>();
const input = ref<UiControlHandle>();
const title = ref("");
const value = ref("");
const description = ref("");
const confirm = ref(false);
const error = ref("");
const busy = ref(false);
let trigger: HTMLElement | null = null;
async function open(options: {
  title: string;
  value?: string;
  description?: string;
  confirm?: boolean;
}) {
  trigger = document.activeElement as HTMLElement;
  title.value = options.title;
  value.value = options.value ?? "";
  description.value = options.description ?? "";
  confirm.value = !!options.confirm;
  error.value = "";
  busy.value = false;
  dialog.value?.open();
  await nextTick();
  input.value?.focus();
  input.value?.select();
}
function close() {
  dialog.value?.close();
  if (trigger?.isConnected) trigger.focus();
}
function submit() {
  if (busy.value || (!confirm.value && !value.value.trim())) return;
  busy.value = true;
  emit("submit", value.value.trim());
}
function fail(message: string) {
  error.value = message;
  busy.value = false;
}
defineExpose({ open, close, fail });
</script>
<template>
  <Teleport to="body">
    <UiDialog
      ref="dialog"
      :labelledby="titleId"
      @cancel="busy ? $event.preventDefault() : emit('cancel')"
    >
      <form @submit.prevent="submit">
        <UiHeading :id="titleId">{{ title }}</UiHeading>
        <UiHint v-if="description" size="xs" :space-after="3" wrap>{{ description }}</UiHint>
        <UiControl
          v-if="!confirm"
          ref="input"
          :id="inputId"
          v-model="value"
          :aria-label="title"
          :disabled="busy"
          required
          maxlength="255"
        />
        <UiMessage v-if="error" tone="danger" size="xs" class="error" role="alert">{{
          error
        }}</UiMessage>
        <UiDialogActions>
          <UiButton
            :disabled="busy"
            @click="
              close();
              emit('cancel');
            "
          >
            Отмена
          </UiButton>
          <UiButton
            type="submit"
            :appearance="confirm ? 'outline' : 'solid'"
            :tone="confirm ? 'danger' : 'neutral'"
            :disabled="busy || (!confirm && !value.trim())"
          >
            {{ busy ? "Выполняется…" : confirm ? "Удалить" : "Сохранить" }}
          </UiButton>
        </UiDialogActions>
      </form>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.error {
  margin: 0 0 var(--sp-3);
  overflow-wrap: anywhere;
}
</style>
