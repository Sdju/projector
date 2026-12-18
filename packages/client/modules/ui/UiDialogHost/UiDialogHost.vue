<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { dialogQueue, resolveDialog } from "../../../common/utilities/dialog.ts";
import UiBadge from "../UiBadge/index.ts";
import UiButton from "../UiButton/index.ts";
import UiControl from "../UiControl/index.ts";
import type { UiControlHandle } from "../UiControl/index.ts";
import UiDialog from "../UiDialog/index.ts";
import UiDialogActions from "../UiDialogActions/index.ts";
import UiHeading from "../UiHeading/index.ts";
import UiHint from "../UiHint/index.ts";

/** Корневой хост встроенных диалогов подтверждения и ввода (см. utilities/dialog.ts). */
const titleId = useId();
const dialog = ref<InstanceType<typeof UiDialog>>();
const input = ref<UiControlHandle>();
const primary = ref<InstanceType<typeof UiButton>>();
const value = ref("");
let trigger: HTMLElement | null = null;

const current = computed(() => dialogQueue.value[0]);
const queuedCount = computed(() => Math.max(0, dialogQueue.value.length - 1));

function restoreFocus() {
  if (trigger?.isConnected) trigger.focus();
  trigger = null;
}

watch(
  current,
  async (next, prev) => {
    if (!next) {
      if (dialog.value?.element?.open) dialog.value.close();
      restoreFocus();
      return;
    }
    if (!prev) {
      const active = document.activeElement;
      trigger = active instanceof HTMLElement ? active : null;
    }
    if (next.kind === "prompt") value.value = next.options.initial ?? "";
    await nextTick();
    if (current.value?.id !== next.id) return;
    if (!dialog.value?.element?.open) dialog.value?.open();
    await nextTick();
    if (current.value?.id !== next.id) return;
    if (next.kind === "prompt") {
      input.value?.focus();
      input.value?.select();
    } else {
      (primary.value?.$el as HTMLElement | undefined)?.focus();
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (dialog.value?.element?.open) dialog.value.close();
});

function cancel(event?: Event) {
  event?.preventDefault();
  if (!current.value) return;
  resolveDialog(current.value.id, null);
}

function submit() {
  const entry = current.value;
  if (!entry) return;
  if (entry.kind === "prompt") {
    if (entry.options.required && !value.value.trim()) return;
    resolveDialog(entry.id, value.value);
    return;
  }
  resolveDialog(entry.id, "confirm");
}

function choose(actionId: string) {
  if (!current.value) return;
  resolveDialog(current.value.id, actionId);
}
</script>

<template>
  <Teleport to="body">
    <UiDialog
      ref="dialog"
      :labelledby="titleId"
      :width="current?.kind === 'confirm' ? current.options.width : undefined"
      dismiss-on-backdrop
      @cancel="cancel"
    >
      <form v-if="current" class="dialog-form" @submit.prevent="submit">
        <div
          v-if="
            (current.kind === 'confirm' && (current.options.eyebrow || current.options.badge)) ||
            queuedCount > 0
          "
          class="dialog-meta"
        >
          <span v-if="current.kind === 'confirm' && current.options.eyebrow" class="dialog-eyebrow">
            {{ current.options.eyebrow }}
          </span>
          <UiBadge v-if="current.kind === 'confirm' && current.options.badge" mono>
            {{ current.options.badge }}
          </UiBadge>
          <UiBadge v-if="queuedCount > 0" tone="info" class="queue-badge">
            +{{ queuedCount }} в очереди
          </UiBadge>
        </div>

        <UiHeading :id="titleId" :space-after="2">{{ current.options.title }}</UiHeading>

        <UiHint v-if="current.options.message" size="xs" :space-after="3" wrap class="dialog-msg">
          {{ current.options.message }}
        </UiHint>

        <template v-if="current.kind === 'confirm'">
          <dl v-if="current.options.details?.length" class="dialog-details">
            <div
              v-for="(item, index) in current.options.details"
              :key="`${item.label}-${index}`"
              class="detail-row"
            >
              <dt class="detail-key">
                <span class="detail-name">{{ item.label }}</span>
                <span v-if="item.hint" class="detail-hint">{{ item.hint }}</span>
              </dt>
              <dd class="detail-val">
                <div v-if="item.tags?.length" class="detail-tags">
                  <UiBadge v-for="(tag, idx) in item.tags" :key="idx" :mono="item.mono" shrink>
                    {{ tag }}
                  </UiBadge>
                </div>
                <pre v-else-if="item.multiline" class="detail-pre">{{ item.value }}</pre>
                <span v-else :class="{ mono: item.mono }">{{ item.value }}</span>
              </dd>
            </div>
          </dl>

          <ul v-if="current.options.items?.length" class="dialog-items">
            <li v-for="(item, index) in current.options.items" :key="index">{{ item }}</li>
          </ul>

          <pre v-if="current.options.code" class="dialog-code">{{ current.options.code }}</pre>
        </template>

        <UiControl
          v-else
          ref="input"
          v-model="value"
          :type="current.options.inputType ?? 'text'"
          :placeholder="current.options.placeholder"
          :aria-label="current.options.title"
          :required="current.options.required"
          :autocomplete="current.options.inputType === 'password' ? 'current-password' : 'off'"
        />

        <UiDialogActions class="dialog-actions">
          <div
            v-if="current.kind === 'confirm' && current.options.extraActions?.length"
            class="extra-actions"
          >
            <UiButton
              v-for="extra in current.options.extraActions"
              :key="extra.id"
              appearance="quiet"
              :tone="extra.tone ?? 'neutral'"
              :title="extra.hint"
              @click="choose(extra.id)"
            >
              {{ extra.label }}
            </UiButton>
          </div>
          <div class="main-actions">
            <UiButton @click="cancel()">
              {{ current.options.cancelLabel ?? "Отмена" }}
            </UiButton>
            <UiButton
              ref="primary"
              type="submit"
              :appearance="
                current.kind === 'confirm' && current.options.tone === 'danger'
                  ? 'outline'
                  : 'solid'
              "
              :tone="
                current.kind === 'confirm' && current.options.tone === 'danger'
                  ? 'danger'
                  : 'neutral'
              "
              :disabled="current.kind === 'prompt' && current.options.required && !value.trim()"
            >
              {{ current.options.confirmLabel ?? "Подтвердить" }}
            </UiButton>
          </div>
        </UiDialogActions>
      </form>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.dialog-form {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dialog-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
}
.dialog-eyebrow {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.queue-badge {
  margin-left: auto;
}
.dialog-msg {
  white-space: pre-line;
  color: var(--text-2);
}
.dialog-details {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  margin: 0 0 var(--sp-3);
  padding: var(--sp-3);
  max-height: min(44dvh, 320px);
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-1);
}
.detail-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-bottom: var(--sp-2);
  border-bottom: 1px solid var(--line-soft, var(--line));
}
.detail-row:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.detail-key {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
}
.detail-name {
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
}
.detail-hint {
  color: var(--muted);
  font-size: var(--fs-2xs);
  opacity: 0.8;
}
.detail-val {
  margin: 0;
  min-width: 0;
  color: var(--text);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.detail-val .mono {
  font: var(--fs-xs) var(--mono);
}
.detail-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
  margin-top: 2px;
}
.detail-pre,
.dialog-code {
  margin: 2px 0 0;
  padding: var(--sp-2);
  max-height: 160px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-0, var(--bg-2));
  color: var(--text);
  font: var(--fs-2xs) var(--mono);
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dialog-code {
  margin: 0 0 var(--sp-3);
  max-height: min(36dvh, 240px);
}
.dialog-items {
  margin: 0 0 var(--sp-3);
  padding: var(--sp-2) var(--sp-3) var(--sp-2) calc(var(--sp-3) + 14px);
  max-height: min(32dvh, 220px);
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-1);
  color: var(--text);
  font: var(--fs-xs) var(--mono);
  line-height: 1.5;
}
.dialog-items li {
  overflow-wrap: anywhere;
}
.dialog-actions {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--sp-2);
}
.extra-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}
.main-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-left: auto;
}
</style>
