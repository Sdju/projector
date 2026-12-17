<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import type { AgentRecentChat } from "../../agent-core/index.ts";
import { RoleAvatar } from "../../agent-roles/index.ts";
import type { DeletedRoleGroup } from "../lib/roles-panel.ts";
import RoleChatList from "./RoleChatList.vue";

defineProps<{
  group: DeletedRoleGroup;
  expanded: boolean;
}>();
const emit = defineEmits<{
  toggle: [];
  open: [chat: AgentRecentChat];
  remove: [chat: AgentRecentChat];
  removeHistory: [];
}>();
</script>

<template>
  <section class="role-group muted-group">
    <div class="role-row">
      <button type="button" class="role-toggle" :aria-expanded="expanded" @click="emit('toggle')">
        <ProjectorIcon
          :name="expanded ? 'chevron-down' : 'chevron-right'"
          class="chev"
          aria-hidden="true"
        />
        <RoleAvatar :avatar="group.avatar" :name="group.title" :size="24" />
        <span class="role-copy">
          <span class="role-name-row">
            <span class="role-name">{{ group.title }}</span>
            <UiBadge tone="neutral">удалена</UiBadge>
          </span>
          <span class="role-meta">{{ group.chats.length }}</span>
        </span>
      </button>
      <div class="role-btns">
        <button
          type="button"
          class="mini-btn"
          :title="`Удалить историю «${group.title}»`"
          :aria-label="`Удалить историю «${group.title}»`"
          @click="emit('removeHistory')"
        >
          <ProjectorIcon name="x" aria-hidden="true" />
        </button>
      </div>
    </div>
    <RoleChatList
      v-if="expanded"
      :chats="group.chats"
      @open="emit('open', $event)"
      @remove="emit('remove', $event)"
    />
  </section>
</template>

<style scoped>
.role-group {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.muted-group {
  opacity: 0.85;
}
.role-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 4px;
  border-radius: var(--r-sm);
}
.role-row:hover {
  background: var(--bg-3);
}
.role-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 5px var(--sp-1);
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.chev {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.role-copy {
  min-width: 0;
  display: grid;
  gap: 1px;
}
.role-name-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.role-name,
.role-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.role-name {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.role-meta {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.role-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  flex-shrink: 0;
}
.mini-btn {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.mini-btn:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line);
  background: var(--bg-2);
}
.mini-btn svg {
  width: 13px;
  height: 13px;
}
</style>
