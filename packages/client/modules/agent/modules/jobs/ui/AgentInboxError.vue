<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import type { Failure } from "../../../../../common/utilities/notice.ts";

const props = defineProps<{ failure: Failure }>();
const emit = defineEmits<{ dismiss: [] }>();
const time = new Date(props.failure.at).toLocaleTimeString("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
});
</script>

<template>
  <article class="item">
    <div class="main">
      <span class="head">
        <ProjectorIcon name="circle-alert" class="alert-icon" aria-hidden="true" />
        <span class="topic">{{ failure.hint || failure.title }}</span>
        <span class="time">{{ time }}</span>
      </span>
      <span class="preview">{{ failure.text }}</span>
    </div>
    <UiButton
      shape="icon"
      size="sm"
      title="Убрать из списка"
      aria-label="Убрать ошибку из списка"
      class="dismiss"
      @click="emit('dismiss')"
    >
      <ProjectorIcon name="x" aria-hidden="true" />
    </UiButton>
  </article>
</template>

<style scoped>
.item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  min-width: 0;
  border-top: 1px solid var(--line);
}
.item:hover {
  background: var(--hover);
}
.main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--text-2);
  text-align: left;
}
.head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
}
.alert-icon {
  flex: none;
  width: 12px;
  height: 12px;
  align-self: center;
  color: var(--err);
}
.topic {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.time {
  flex: none;
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.preview {
  padding-left: calc(12px + var(--sp-2));
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.dismiss {
  margin: var(--sp-1) var(--sp-2) 0 0;
}
</style>
