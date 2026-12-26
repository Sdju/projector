<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiHint } from "../../ui/UiHint/index.ts";
import RoleAvatar from "./RoleAvatar.vue";
import type { ClientAgent } from "../../agents-integration/catalog/index.ts";
import {
  roleDisplayName,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import type { ListenerState } from "../api/roles.ts";
import { SERVICE_ICONS, serviceSubtitle } from "../model/service-role.ts";
import { serviceRoleTarget, type AgentTargetValue } from "../model/target-select.ts";

export interface RoleBotSummary {
  paused?: boolean;
  projectName?: string;
  count: number;
}

const props = defineProps<{
  chatRoles: AgentRoleView[];
  serviceRoles: AgentRoleView[];
  agents: ClientAgent[];
  routers?: readonly AgentRouter[];
  file: string;
  busy: string;
  drafts: Record<string, AgentTargetValue>;
  listener?: ListenerState | null;
  botByRole?: Record<string, RoleBotSummary>;
}>();
const emit = defineEmits<{ open: [id: string]; add: [] }>();

const agentTitleOf = (backend: string) =>
  props.agents.find((agent) => agent.backend === backend)?.title ?? backend;
const agentIconOf = (backend: string) =>
  props.agents.find((agent) => agent.backend === backend)?.icon;
const routerNameOf = (id: string) => {
  const router = props.routers?.find((item) => item.id === id);
  return router ? `Роутер · ${router.name}` : `Роутер (${id})`;
};
const subtitleOf = (role: AgentRoleView) =>
  serviceSubtitle(
    role,
    props.drafts[role.id] ?? serviceRoleTarget(role),
    props.routers,
    props.listener,
  );
</script>

<template>
  <div class="overview-head">
    <div>
      <h3>Роли и боты</h3>
      <p class="summary">
        Выберите роль, чтобы настроить профиль, промпт, модель, инструменты и при необходимости
        включить режим бота с Home Chat, памятью и расписаниями.
      </p>
    </div>
    <UiButton
      appearance="solid"
      size="sm"
      :busy="busy === 'new'"
      :disabled="!!busy"
      @click="emit('add')"
    >
      <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
      Новая роль
    </UiButton>
  </div>

  <p v-if="!chatRoles.length" class="empty">
    Ролей чатов пока нет. Создайте первую роль — она появится в панели ролей, меню «+» и навигации
    настроек.
  </p>
  <div v-else class="role-grid">
    <button
      v-for="role in chatRoles"
      :key="role.id"
      type="button"
      class="role-tile"
      :data-role-list-id="role.id"
      @click="emit('open', role.id)"
    >
      <RoleAvatar
        :avatar="role.avatar"
        :name="roleDisplayName(role)"
        :fallback-icon="agentIconOf(role.agent)"
        :size="34"
      />
      <span class="tile-copy">
        <span class="tile-title-row">
          <span class="tile-title">{{ roleDisplayName(role) }}</span>
          <UiBadge v-if="botByRole?.[role.id]" tone="neutral">бот</UiBadge>
          <UiBadge v-if="botByRole?.[role.id]?.paused" tone="warning">пауза</UiBadge>
        </span>
        <span class="tile-sub">
          {{
            role.routerId
              ? `${role.displayName && role.displayName !== role.name ? `${role.name} · ` : ""}${routerNameOf(role.routerId)}`
              : role.displayName && role.displayName !== role.name
                ? `${role.name} · ${agentTitleOf(role.agent)}`
                : agentTitleOf(role.agent)
          }}<template v-if="botByRole?.[role.id]?.projectName">
            · {{ botByRole[role.id]?.projectName }}
          </template>
        </span>
        <span v-if="role.description" class="tile-desc">{{ role.description }}</span>
      </span>
      <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
    </button>
  </div>

  <div class="overview-head service-section-head">
    <div>
      <h3>Служебные роли</h3>
      <p class="summary">Внутренние вызовы Projector без инструментов; не меняют модель чатов.</p>
    </div>
  </div>

  <div class="role-grid">
    <button
      v-for="role in serviceRoles"
      :key="role.id"
      type="button"
      class="role-tile"
      :data-role-list-id="role.id"
      @click="emit('open', role.id)"
    >
      <span class="service-icon-box" aria-hidden="true">
        <ProjectorIcon :name="SERVICE_ICONS[role.id] ?? 'settings'" class="service-icon" />
      </span>
      <span class="tile-copy">
        <span class="tile-title">{{ role.name }}</span>
        <span class="tile-sub">{{ subtitleOf(role) }}</span>
      </span>
      <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
    </button>
  </div>

  <UiHint>Файл настроек: <code>{{ file }}</code></UiHint>
</template>

<style scoped>
.overview-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.service-section-head {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
h3 {
  margin: 0 0 2px;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.summary {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--sp-2);
}
.role-tile {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.role-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.tile-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.tile-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tile-title,
.tile-sub,
.tile-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tile-title {
  font-size: var(--fs-xs);
  font-weight: 600;
}
.tile-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.tile-desc {
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.tile-chev {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--faint);
}
.service-icon-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.service-icon {
  width: 16px;
  height: 16px;
}
.empty {
  margin: 0;
  padding: var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  color: var(--muted);
  font-size: var(--fs-xs);
  text-align: center;
}
code {
  overflow-wrap: anywhere;
}
</style>
