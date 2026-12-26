<script setup lang="ts">
import { ProjectorIcon } from "../icons/index.ts";
import { UiBadge } from "../UiBadge/index.ts";
import { UiButton } from "../UiButton/index.ts";
import { UiCard } from "../UiCard/index.ts";
import { UiHint } from "../UiHint/index.ts";
import { UiInline } from "../UiInline/index.ts";
import { UiMessage } from "../UiMessage/index.ts";
import type { EditorCardTab } from "./types.ts";

defineProps<{
  title: string;
  dirty?: boolean;
  busy?: boolean;
  error?: string;
  tabs: readonly EditorCardTab[];
  activeTab: string;
  tabsLabel: string;
  duplicateTitle?: string;
  removeTitle?: string;
}>();

const emit = defineEmits<{
  "update:activeTab": [id: string];
  save: [];
  revert: [];
  duplicate: [];
  remove: [];
}>();
</script>

<template>
  <UiCard as="section" appearance="frame" class="ui-editor-card">
    <header class="editor-head">
      <div class="identity">
        <slot name="avatar" />
        <div class="identity-copy">
          <div class="title-row">
            <h4>{{ title }}</h4>
            <slot name="badges" />
            <UiBadge v-if="dirty" tone="warning">Не сохранено</UiBadge>
          </div>
          <p v-if="$slots.subtitle" class="subtitle">
            <slot name="subtitle" />
          </p>
        </div>
      </div>
      <UiInline :gap="2" class="head-actions">
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy"
          :disabled="busy || !dirty"
          @click="emit('save')"
          >Сохранить</UiButton
        >
        <UiButton
          v-if="dirty"
          appearance="quiet"
          size="sm"
          :disabled="busy"
          title="Отменить несохранённые правки"
          @click="emit('revert')"
          >Отменить</UiButton
        >
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          :title="duplicateTitle"
          @click="emit('duplicate')"
        >
          <ProjectorIcon name="copy" class="btn-icon" aria-hidden="true" />
        </UiButton>
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          :title="removeTitle"
          @click="emit('remove')"
          >Удалить</UiButton
        >
      </UiInline>
    </header>

    <nav class="tabs" role="tablist" :aria-label="tabsLabel">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === tab.id"
        :class="{ active: activeTab === tab.id }"
        @click="emit('update:activeTab', tab.id)"
      >
        {{ tab.label }}
        <span v-if="tab.dot" class="tab-dot" aria-hidden="true" />
        <span v-if="tab.meta" class="tab-meta">{{ tab.meta }}</span>
      </button>
    </nav>

    <div class="tab-pane">
      <slot />
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiHint v-if="$slots.footer" class="footer-hint">
      <slot name="footer" />
    </UiHint>
  </UiCard>
</template>

<style scoped>
.ui-editor-card {
  display: grid;
  gap: var(--sp-3);
  align-content: start;
}
.editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.identity {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
  flex: 1;
}
.identity-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  overflow-wrap: anywhere;
}
.subtitle {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.head-actions {
  flex-shrink: 0;
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.tabs {
  display: flex;
  gap: var(--sp-1);
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.tab:hover {
  color: var(--text);
}
.tab.active {
  color: var(--text);
  border-bottom-color: var(--info, var(--text));
}
.tab-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--info, #3b82f6);
}
.tab-meta {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.tab-pane {
  display: grid;
  gap: var(--sp-3);
}
.footer-hint {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
