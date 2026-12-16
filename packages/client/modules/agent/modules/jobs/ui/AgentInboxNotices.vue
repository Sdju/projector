<script setup lang="ts">
import type { TrustNotice } from "@ai-projector/core/modules/trust-notices/index.ts";
import AgentInboxNotice from "./AgentInboxNotice.vue";

defineProps<{
  notices: TrustNotice[];
  noticeUnread: number;
  busyNotice: string;
  hrefOf: (notice: TrustNotice) => string;
  isRead: (notice: TrustNotice) => boolean;
}>();
const emit = defineEmits<{
  open: [event: MouseEvent, notice: TrustNotice];
  trust: [notice: TrustNotice];
  read: [notice: TrustNotice];
}>();
</script>

<template>
  <section v-if="notices.length" class="group">
    <header class="group-head">
      <span class="project">Доверие</span>
      <span v-if="noticeUnread" class="group-alert">{{ noticeUnread }}</span>
    </header>
    <AgentInboxNotice
      v-for="notice in notices"
      :key="notice.id"
      :notice="notice"
      :href="hrefOf(notice)"
      :unread="!isRead(notice)"
      :busy="busyNotice === notice.id"
      @open="(event) => emit('open', event, notice)"
      @trust="emit('trust', notice)"
      @read="emit('read', notice)"
    />
  </section>
</template>

<style scoped>
.group {
  display: grid;
  min-width: 0;
  margin-top: var(--sp-2);
}
.group-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.project {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-alert {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
</style>
