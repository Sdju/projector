<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import AgentChatRoleCard from "./AgentChatRoleCard.vue";
import RoleAvatar from "./RoleAvatar.vue";
import { computed, onMounted, ref, watch } from "vue";
import { formatMediaPrice } from "@ai-projector/core/modules/media/index.ts";
import {
  COMMIT_MESSAGE_ROLE,
  DEFAULT_COMMIT_MESSAGE_PROMPT,
  MEDIA_ROLE_CONTEXT_LIMIT,
  ROLE_LIMITS,
  mediaModelSelection,
  roleDisplayName,
  type AgentRole,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { focusedRoleId } from "../model/nav.ts";
import { useAgentRoleSettings } from "../model/roles.ts";
import { roleResources } from "../model/resources.ts";

const props = defineProps<{
  /** Role selected from the SettingsSidebar navigation; absent on the overview page. */
  roleId?: string;
  /** Navigates to a role page or back to the overview in SettingsSidebar. */
  onOpen?: (id?: string) => void;
}>();

const {
  roles,
  serviceRoles,
  chatRoles,
  agents,
  file,
  modelOptions,
  mediaOptionsFor,
  mediaModelOf,
  listener,
  controlsFor,
  busy,
  error,
  load,
  setService,
  resetService,
  createChat,
  saveChat,
  removeChat,
  commands,
} = useAgentRoleSettings();
const activate = () => commands.scope.activate();

/** Fallback selection when mounted standalone without SettingsWorkbench navigation. */
const localRoleId = ref("");
const drafts = ref<Record<string, string>>({});
const prompts = ref<Record<string, string>>({});

type ServiceRole = (typeof serviceRoles.value)[number];

const SERVICE_ICONS: Record<string, string> = {
  doctor: "stethoscope",
  lens: "eye",
  judge: "scale",
  listener: "mic",
  "commit-message": "git-commit",
};

const activeRoleId = computed(() => (props.onOpen ? (props.roleId ?? "") : localRoleId.value));
const selectedRole = computed(() => roles.value.find((role) => role.id === activeRoleId.value));

function openRole(id?: string) {
  if (props.onOpen) props.onOpen(id);
  else localRoleId.value = id ?? "";
}

watch(
  [roles, focusedRoleId],
  () => {
    if (focusedRoleId.value && roles.value.some((role) => role.id === focusedRoleId.value)) {
      const id = focusedRoleId.value;
      focusedRoleId.value = "";
      openRole(id);
    }
  },
  { immediate: true },
);

function agentTitleOf(backend: string): string {
  return agents.value.find((agent) => agent.backend === backend)?.title ?? backend;
}

function agentIconOf(backend: string): string | undefined {
  return agents.value.find((agent) => agent.backend === backend)?.icon;
}

function serviceSubtitle(role: ServiceRole): string {
  const chosen = providerOf(role);
  if (!chosen) {
    if (role.media)
      return listener.value?.model ? `Авто · ${listener.value.model}` : "Автоматически";
    if (role.id === COMMIT_MESSAGE_ROLE) return "По умолчанию";
    return "Как в чате";
  }
  const colon = chosen.indexOf(":");
  return colon > 0 ? chosen.slice(colon + 1) : chosen;
}

const providerOf = (role: { id: string; selection?: Record<string, string> }) =>
  drafts.value[role.id] ?? role.selection?.provider ?? "";

const promptOf = (role: { id: string; prompt?: string }) =>
  prompts.value[role.id] ??
  role.prompt ??
  (role.id === COMMIT_MESSAGE_ROLE ? DEFAULT_COMMIT_MESSAGE_PROMPT : "");

function choose(role: { id: string }, event: Event) {
  drafts.value = {
    ...drafts.value,
    [role.id]: (event.target as HTMLSelectElement).value,
  };
}

function editPrompt(role: { id: string }, event: Event) {
  prompts.value = {
    ...prompts.value,
    [role.id]: (event.target as HTMLTextAreaElement).value,
  };
}

/** Media models in provider groups: the same model id may be offered by two providers. */
function mediaGroups(role: ServiceRole) {
  const current = providerOf(role);
  const groups = new Map<
    string,
    { id: string; providerName: string; options: { value: string; name: string }[] }
  >();
  for (const option of mediaOptionsFor(role)) {
    const group = groups.get(option.providerId) ?? {
      id: option.providerId,
      providerName: option.providerName,
      options: [],
    };
    group.options.push({ value: option.value, name: option.name });
    groups.set(option.providerId, group);
  }
  // A saved model may have disappeared from the catalog; keep it selectable with a warning.
  if (current && !mediaOptionsFor(role).some((option) => option.value === current))
    return [
      ...groups.values(),
      {
        id: "saved",
        providerName: "Сохранённая модель",
        options: [{ value: current, name: `${current} — недоступна` }],
      },
    ];
  return [...groups.values()];
}

/** A saved model may have disappeared from the provider list; keep it visible with a warning. */
function optionsFor(role: ServiceRole) {
  const value = providerOf(role);
  const options = modelOptions.value;
  if (!value || options.some((option) => option.value === value)) return options;
  return [...options, { value, name: `${value} — недоступна` }];
}

/** Whether the card has something to reset: a saved choice, its context or an unsaved edit. */
function canReset(role: ServiceRole) {
  return (
    !!role.selection.provider ||
    !!role.prompt ||
    drafts.value[role.id] !== undefined ||
    prompts.value[role.id] !== undefined
  );
}

/** The model the role would call now: its own choice, or Listener's automatic resolution. */
function activeModel(role: ServiceRole) {
  if (!role.media) return undefined;
  const chosen = mediaModelSelection(role.selection);
  if (chosen) return mediaModelOf(chosen.providerId, chosen.model);
  if (role.id === "listener" && listener.value?.providerId && listener.value.model)
    return mediaModelOf(listener.value.providerId, listener.value.model);
  return undefined;
}

/** One line about the model under the card: what it is and what it costs. */
function mediaSummary(role: ServiceRole): string {
  const model = activeModel(role);
  if (!model) return "";
  const prices = (model.prices ?? []).map((price) => formatMediaPrice(price)).join(" · ");
  return [model.description, prices].filter(Boolean).join(" · ");
}

function clearServiceDraft(role: ServiceRole) {
  delete drafts.value[role.id];
  delete prompts.value[role.id];
}

async function saveServiceRole(role: ServiceRole) {
  await setService(role.id, providerOf(role), prompts.value[role.id])
    .then(() => clearServiceDraft(role))
    .catch(() => undefined);
}

async function resetServiceRole(role: ServiceRole) {
  await resetService(role.id)
    .then(() => clearServiceDraft(role))
    .catch(() => undefined);
}

async function addChatRole() {
  const created = await createChat().catch(() => undefined);
  if (created) openRole(created.id);
}

async function duplicateChatRole(value: Partial<AgentRole>) {
  const created = await createChat(value).catch(() => undefined);
  if (created) openRole(created.id);
}

async function saveChatRole(role: { id: string }, value: Parameters<typeof saveChat>[1]) {
  await saveChat(role.id, value).catch(() => undefined);
}

async function removeChatRole(role: { id: string }) {
  await removeChat(role.id).catch(() => undefined);
  openRole(undefined);
}

onMounted(() => void load().catch(() => undefined));
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <template v-if="selectedRole && selectedRole.kind === 'chat'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          Все роли
        </UiButton>
      </div>
      <AgentChatRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :agents="agents"
        :controls-for="controlsFor"
        :resources-for="roleResources"
        :busy="busy === selectedRole.id"
        @save="(value) => saveChatRole(selectedRole!, value)"
        @duplicate="duplicateChatRole"
        @remove="removeChatRole(selectedRole!)"
      />
    </template>

    <template v-else-if="selectedRole && selectedRole.kind === 'service'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          Все роли
        </UiButton>
      </div>
      <UiCard
        :key="selectedRole.id"
        as="section"
        appearance="frame"
        class="role"
        :data-role-id="selectedRole.id"
      >
        <header class="service-head">
          <span class="service-icon-lg" aria-hidden="true">
            <ProjectorIcon
              :name="SERVICE_ICONS[selectedRole.id] ?? 'settings'"
              class="service-icon"
            />
          </span>
          <div class="service-copy">
            <div class="service-title-row">
              <h4>{{ selectedRole.name }}</h4>
              <UiBadge tone="neutral">служебная</UiBadge>
            </div>
            <p class="summary">{{ selectedRole.description }}</p>
          </div>
        </header>

        <UiField
          v-slot="{ control }"
          :label="selectedRole.media ? 'модель распознавания' : 'модель'"
        >
          <UiControl
            as="select"
            v-bind="control"
            :value="providerOf(selectedRole)"
            :disabled="busy === selectedRole.id"
            @change="choose(selectedRole, $event)"
          >
            <option value="">
              <template v-if="selectedRole.media">Автоматически — первая доступная</template>
              <template v-else-if="selectedRole.id === COMMIT_MESSAGE_ROLE"
                >Первая у активного провайдера</template
              >
              <template v-else>Как в чате</template>
            </option>
            <template v-if="selectedRole.media">
              <optgroup
                v-for="group in mediaGroups(selectedRole)"
                :key="group.id"
                :label="group.providerName"
              >
                <option v-for="option in group.options" :key="option.value" :value="option.value">
                  {{ option.name }}
                </option>
              </optgroup>
            </template>
            <template v-else>
              <option
                v-for="option in optionsFor(selectedRole)"
                :key="option.value"
                :value="option.value"
              >
                {{ option.name }}
              </option>
            </template>
          </UiControl>
        </UiField>

        <UiField
          v-if="selectedRole.media || selectedRole.id === COMMIT_MESSAGE_ROLE"
          v-slot="{ control }"
          :label="selectedRole.media ? 'контекст' : 'промпт'"
        >
          <UiControl
            as="textarea"
            v-bind="control"
            :value="promptOf(selectedRole)"
            :rows="selectedRole.media ? 3 : 8"
            :maxlength="selectedRole.media ? MEDIA_ROLE_CONTEXT_LIMIT : ROLE_LIMITS.prompt"
            :disabled="busy === selectedRole.id"
            :placeholder="selectedRole.media ? 'Имена, термины, названия проектов' : undefined"
            @input="editPrompt(selectedRole, $event)"
          />
        </UiField>

        <UiHint v-if="selectedRole.id === COMMIT_MESSAGE_ROLE">
          Пустой промпт возвращает стандартные инструкции. История коммитов и diff передаются модели
          отдельно.
        </UiHint>

        <UiInline>
          <UiButton
            appearance="solid"
            size="sm"
            :busy="busy === selectedRole.id"
            :disabled="busy === selectedRole.id"
            @click="saveServiceRole(selectedRole)"
            >Сохранить</UiButton
          >
          <UiButton
            appearance="outline"
            size="sm"
            :disabled="busy === selectedRole.id || !canReset(selectedRole)"
            @click="resetServiceRole(selectedRole)"
          >
            <template v-if="selectedRole.media">Автоматически</template>
            <template v-else-if="selectedRole.id === COMMIT_MESSAGE_ROLE"
              >Сбросить модель и промпт</template
            >
            <template v-else>Как в чате</template>
          </UiButton>
        </UiInline>

        <UiHint v-if="!providerOf(selectedRole) && selectedRole.id !== COMMIT_MESSAGE_ROLE">
          <template v-if="selectedRole.media">
            Модель берётся автоматически: первая доступная модель распознавания речи.
          </template>
          <template v-else>
            Модель берётся из чата, а если её там нет — у активного провайдера.
          </template>
        </UiHint>
        <UiHint v-if="selectedRole.media">
          <template v-if="!mediaOptionsFor(selectedRole).length">
            Моделей распознавания нет: включите провайдера с адаптером речи.
          </template>
          <template v-else-if="listener?.model">
            Сейчас: {{ listener.providerName }} · {{ listener.model
            }}{{ listener.auto ? " (автоматически)" : "" }}. Контекст уходит провайдеру как
            подсказка и не заменяет инструкции.
          </template>
        </UiHint>
        <UiHint v-if="selectedRole.media && mediaSummary(selectedRole)">{{
          mediaSummary(selectedRole)
        }}</UiHint>
      </UiCard>
    </template>

    <template v-else>
      <div class="overview-head">
        <div>
          <h3>Роли чатов</h3>
          <p class="summary">
            Выберите роль в навигации слева или здесь, чтобы настроить её имя, аватар, промпт,
            модель и инструменты.
          </p>
        </div>
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy === 'new'"
          :disabled="!!busy"
          @click="addChatRole"
        >
          <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
          Новая роль
        </UiButton>
      </div>

      <p v-if="!chatRoles.length" class="empty">
        Ролей чатов пока нет. Создайте первую роль — она появится в панели ролей, меню «+» и
        навигации настроек.
      </p>
      <div v-else class="role-grid">
        <button
          v-for="role in chatRoles"
          :key="role.id"
          type="button"
          class="role-tile"
          :data-role-list-id="role.id"
          @click="openRole(role.id)"
        >
          <RoleAvatar
            :avatar="role.avatar"
            :name="roleDisplayName(role)"
            :fallback-icon="agentIconOf(role.agent)"
            :size="34"
          />
          <span class="tile-copy">
            <span class="tile-title">{{ roleDisplayName(role) }}</span>
            <span class="tile-sub">
              {{
                role.routerId
                  ? `${role.displayName && role.displayName !== role.name ? `${role.name} · ` : ""}Роутер (${role.routerId})`
                  : role.displayName && role.displayName !== role.name
                    ? `${role.name} · ${agentTitleOf(role.agent)}`
                    : agentTitleOf(role.agent)
              }}
            </span>
            <span v-if="role.description" class="tile-desc">{{ role.description }}</span>
          </span>
          <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
        </button>
      </div>

      <div class="overview-head service-section-head">
        <div>
          <h3>Служебные роли</h3>
          <p class="summary">
            Внутренние вызовы Projector без инструментов; не меняют модель чатов.
          </p>
        </div>
      </div>

      <div class="role-grid">
        <button
          v-for="role in serviceRoles"
          :key="role.id"
          type="button"
          class="role-tile"
          :data-role-list-id="role.id"
          @click="openRole(role.id)"
        >
          <span class="service-icon-box" aria-hidden="true">
            <ProjectorIcon :name="SERVICE_ICONS[role.id] ?? 'settings'" class="service-icon" />
          </span>
          <span class="tile-copy">
            <span class="tile-title">{{ role.name }}</span>
            <span class="tile-sub">{{ serviceSubtitle(role) }}</span>
          </span>
          <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
        </button>
      </div>

      <UiHint>Файл настроек: <code>{{ file }}</code></UiHint>
    </template>
  </UiSettingsSection>
</template>

<style scoped>
.crumb-row {
  display: flex;
  align-items: center;
}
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
h4 {
  margin: 0;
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
.service-icon-box,
.service-icon-lg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.service-icon-box {
  width: 34px;
  height: 34px;
}
.service-icon-lg {
  width: 38px;
  height: 38px;
}
.service-icon {
  width: 16px;
  height: 16px;
}
.role {
  display: grid;
  gap: var(--sp-3);
}
.service-head {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.service-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.service-title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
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
