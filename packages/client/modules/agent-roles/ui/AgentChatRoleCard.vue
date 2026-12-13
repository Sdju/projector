<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import RoleAvatar from "./RoleAvatar.vue";
import RoleAvatarPicker from "./RoleAvatarPicker.vue";
import { computed, onMounted, reactive, ref, watch } from "vue";
import type { ClientAgent } from "../../agents-integration/catalog/index.ts";
import { focusedRoleId, revealFocusedRole } from "../model/nav.ts";
import type { RoleControl } from "../model/roles.ts";
import type { RoleMcpServer, RoleResources, RoleSkill } from "../model/resources.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { loadAgentRouters } from "../../agent-routers/index.ts";
import {
  ROLE_LIMITS,
  ROLE_TEMPLATE_VARIABLES,
  roleDisplayName,
  type AgentRole,
  type AgentRoleAvatar,
  type AgentRoleSelection,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";

const props = defineProps<{
  role: AgentRoleView;
  agents: ClientAgent[];
  controlsFor: (agent: string) => Promise<RoleControl[]>;
  resourcesFor: () => Promise<RoleResources>;
  busy: boolean;
}>();
const emit = defineEmits<{
  save: [value: Partial<AgentRole>];
  duplicate: [value: Partial<AgentRole>];
  remove: [];
}>();

type ResourceMode = "all" | "some" | "none";
type EditorTab = "profile" | "prompt" | "agent" | "resources";

const SOURCE_LABELS = { user: "личный", project: "проект", system: "встроенный" } as const;
const sourceLabel = (source: RoleSkill["source"]) => SOURCE_LABELS[source];
const TEMPLATE_TOKENS = ROLE_TEMPLATE_VARIABLES.map((name) => `{${name}}`);

const activeTab = ref<EditorTab>("profile");
const skillFilter = ref("");
const mcpFilter = ref("");
const promptEl = ref<HTMLTextAreaElement>();

const draft = reactive({
  name: "",
  displayName: "",
  avatar: undefined as AgentRoleAvatar | undefined,
  description: "",
  agent: "projector",
  routerId: "",
  selection: {} as AgentRoleSelection,
  prompt: "",
  template: false,
  skillsMode: "all" as ResourceMode,
  skills: [] as string[],
  mcpMode: "all" as ResourceMode,
  mcp: [] as string[],
});
const controls = ref<RoleControl[]>([]);
const routers = ref<AgentRouter[]>([]);
const resources = ref<RoleResources>({ skills: [], mcp: [] });
const loading = ref(false);
const resourcesLoading = ref(false);
const error = ref("");
const currentAgent = computed(() => props.agents.find((agent) => agent.backend === draft.agent));
const agentAvailable = computed(() => Boolean(currentAgent.value));

function modeOf(names: string[] | undefined): ResourceMode {
  if (names === undefined) return "all";
  return names.length ? "some" : "none";
}

function adopt(role: AgentRoleView) {
  draft.name = role.name;
  draft.displayName = role.displayName ?? "";
  draft.avatar = role.avatar ? { ...role.avatar } : undefined;
  draft.description = role.description ?? "";
  draft.agent = role.agent;
  draft.routerId = role.routerId ?? "";
  draft.selection = { ...role.selection };
  draft.prompt = role.prompt ?? "";
  draft.template = role.template === true;
  draft.skillsMode = modeOf(role.skills);
  draft.skills = [...(role.skills ?? [])];
  draft.mcpMode = modeOf(role.mcp);
  draft.mcp = [...(role.mcp ?? [])];
  error.value = "";
}

function resourceValue(mode: ResourceMode, names: string[]): string[] | undefined {
  if (mode === "all") return undefined;
  if (mode === "none") return [];
  return [...names];
}

function payloadOfDraft(): Partial<AgentRole> {
  const skills = resourceValue(draft.skillsMode, draft.skills);
  const mcp = resourceValue(draft.mcpMode, draft.mcp);
  return {
    name: draft.name.trim(),
    ...(draft.displayName.trim() ? { displayName: draft.displayName.trim() } : {}),
    ...(draft.avatar ? { avatar: { ...draft.avatar } } : {}),
    description: draft.description.trim(),
    agent: draft.agent,
    ...(draft.routerId ? { routerId: draft.routerId } : {}),
    selection: { ...draft.selection },
    prompt: draft.prompt.trim(),
    ...(draft.template ? { template: true } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(mcp !== undefined ? { mcp } : {}),
  };
}

function sameAvatar(a: AgentRoleAvatar | undefined, b: AgentRoleAvatar | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind || a.value !== b.value) return false;
  if (a.kind === "image" || b.kind === "image") return true;
  return (a.color ?? "neutral") === (b.color ?? "neutral");
}

function sameStringList(a: string[] | undefined, b: string[] | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

function sameSelection(a: AgentRoleSelection, b: AgentRoleSelection): boolean {
  const aKeys = Object.keys(a).filter((key) => a[key]);
  const bKeys = Object.keys(b).filter((key) => b[key]);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

const dirty = computed(() => {
  const role = props.role;
  const skills = resourceValue(draft.skillsMode, draft.skills);
  const mcp = resourceValue(draft.mcpMode, draft.mcp);
  return (
    draft.name.trim() !== role.name ||
    draft.displayName.trim() !== (role.displayName ?? "") ||
    !sameAvatar(draft.avatar, role.avatar) ||
    draft.description.trim() !== (role.description ?? "") ||
    draft.agent !== role.agent ||
    draft.routerId !== (role.routerId ?? "") ||
    !sameSelection(draft.selection, role.selection) ||
    draft.prompt.trim() !== (role.prompt ?? "") ||
    draft.template !== (role.template === true) ||
    !sameStringList(skills, role.skills) ||
    !sameStringList(mcp, role.mcp)
  );
});

const previewTitle = computed(() =>
  roleDisplayName({
    name: draft.name.trim() || props.role.name,
    displayName: draft.displayName.trim() || undefined,
  }),
);

const resourceSummary = computed(() => {
  const parts: string[] = [];
  if (draft.skillsMode === "some") parts.push(`${draft.skills.length} нав.`);
  else if (draft.skillsMode === "none") parts.push("без нав.");
  if (draft.mcpMode === "some") parts.push(`${draft.mcp.length} MCP`);
  else if (draft.mcpMode === "none") parts.push("без MCP");
  return parts.join(" · ");
});

async function loadControls(agent: string) {
  loading.value = true;
  error.value = "";
  try {
    const choice = await props.controlsFor(agent);
    if (draft.agent === agent && agentAvailable.value) controls.value = choice;
  } catch (cause) {
    controls.value = [];
    error.value = cause instanceof Error ? cause.message : "Не удалось получить настройки агента";
  } finally {
    loading.value = false;
  }
}

async function loadResources() {
  resourcesLoading.value = true;
  try {
    resources.value = await props.resourcesFor();
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Не удалось получить навыки и MCP-серверы";
  } finally {
    resourcesLoading.value = false;
  }
}

watch(() => props.role, adopt, { immediate: true });
watch(
  [() => draft.agent, agentAvailable],
  ([agent, available]) => {
    controls.value = [];
    error.value = "";
    loading.value = false;
    if (available) void loadControls(agent);
  },
  { immediate: true },
);
watch(focusedRoleId, (id) => {
  if (id === props.role.id) void revealFocusedRole(id);
});
onMounted(() => {
  void loadResources();
  void loadAgentRouters()
    .then((data) => {
      routers.value = data.routers;
    })
    .catch(() => {});
  void revealFocusedRole(props.role.id);
});

function chooseAgent(event: Event) {
  const agent = (event.target as HTMLSelectElement).value;
  if (agent === draft.agent) return;
  draft.agent = agent;
  // Settings of another agent usually have other ids: keep only what exists after loading.
  draft.selection = {};
}

function valueOf(control: RoleControl): string {
  return draft.selection[control.id] ?? "";
}

function chooseControl(control: RoleControl, event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value) draft.selection = { ...draft.selection, [control.id]: value };
  else {
    const next = { ...draft.selection };
    delete next[control.id];
    draft.selection = next;
  }
}

/** A saved value may have disappeared from the agent's current options; keep it visible. */
function optionsFor(control: RoleControl) {
  const value = valueOf(control);
  if (!value || control.options.some((option) => option.value === value)) return control.options;
  return [...control.options, { value, name: `${value} — недоступно` }];
}

/** A selected name may no longer exist; keep it visible so saving does not silently drop it. */
function skillChoices(): RoleSkill[] {
  const known = new Set(resources.value.skills.map((skill) => skill.name));
  const all = [
    ...resources.value.skills,
    ...draft.skills
      .filter((name) => !known.has(name))
      .map((name) => ({
        name,
        description: "недоступен в этом проекте",
        kind: "skill" as const,
        source: "user" as const,
      })),
  ];
  const q = skillFilter.value.trim().toLocaleLowerCase();
  return q
    ? all.filter(
        (item) =>
          item.name.toLocaleLowerCase().includes(q) ||
          item.description.toLocaleLowerCase().includes(q),
      )
    : all;
}

function mcpChoices(): RoleMcpServer[] {
  const known = new Set(resources.value.mcp.map((server) => server.name));
  const all = [
    ...resources.value.mcp,
    ...draft.mcp
      .filter((name) => !known.has(name))
      .map((name) => ({
        name,
        source: "user" as const,
        kind: "stdio" as const,
      })),
  ];
  const q = mcpFilter.value.trim().toLocaleLowerCase();
  return q ? all.filter((item) => item.name.toLocaleLowerCase().includes(q)) : all;
}

function toggleSkill(name: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  draft.skills = checked
    ? [...new Set([...draft.skills, name])]
    : draft.skills.filter((item) => item !== name);
}

function toggleMcp(name: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  draft.mcp = checked
    ? [...new Set([...draft.mcp, name])]
    : draft.mcp.filter((item) => item !== name);
}

function insertToken(token: string) {
  const el = promptEl.value;
  if (!el) {
    draft.prompt = draft.prompt ? `${draft.prompt}\n${token}` : token;
    return;
  }
  const start = el.selectionStart ?? draft.prompt.length;
  const end = el.selectionEnd ?? start;
  const next = `${draft.prompt.slice(0, start)}${token}${draft.prompt.slice(end)}`;
  draft.prompt = next.slice(0, ROLE_LIMITS.prompt);
  requestAnimationFrame(() => {
    el.focus();
    const pos = Math.min(start + token.length, draft.prompt.length);
    el.setSelectionRange(pos, pos);
  });
}

function save() {
  if (!draft.name.trim()) {
    error.value = "Укажите название роли";
    activeTab.value = "profile";
    return;
  }
  emit("save", payloadOfDraft());
}

function duplicate() {
  const base = payloadOfDraft();
  emit("duplicate", {
    ...base,
    name: `${base.name || props.role.name} (копия)`.slice(0, ROLE_LIMITS.name),
  });
}

function revert() {
  adopt(props.role);
}

async function remove() {
  if (
    await confirmDialog({
      title: `Удалить роль «${props.role.name}»?`,
      confirmLabel: "Удалить",
      tone: "danger",
    })
  )
    emit("remove");
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="role" :data-role-id="role.id">
    <header class="editor-head">
      <div class="identity">
        <RoleAvatar
          :avatar="draft.avatar"
          :name="previewTitle"
          :fallback-icon="currentAgent?.icon"
          :size="40"
        />
        <div class="identity-copy">
          <div class="title-row">
            <h4>{{ draft.name.trim() || role.name }}</h4>
            <UiBadge v-if="dirty" tone="warning">Не сохранено</UiBadge>
            <UiBadge v-if="role.builtin" tone="neutral">встроенная</UiBadge>
          </div>
          <p class="subtitle">
            <span v-if="draft.displayName.trim() && draft.displayName.trim() !== draft.name.trim()">
              В чате: {{ draft.displayName.trim() }} ·
            </span>
            <span>{{ currentAgent?.title ?? draft.agent }}</span>
            <span v-if="draft.template"> · шаблон</span>
          </p>
        </div>
      </div>
      <UiInline :gap="2" class="head-actions">
        <UiButton appearance="solid" size="sm" :busy="busy" :disabled="busy || !dirty" @click="save"
          >Сохранить</UiButton
        >
        <UiButton
          v-if="dirty"
          appearance="quiet"
          size="sm"
          :disabled="busy"
          title="Отменить несохранённые правки"
          @click="revert"
          >Отменить</UiButton
        >
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          title="Создать копию роли"
          @click="duplicate"
        >
          <ProjectorIcon name="copy" class="btn-icon" aria-hidden="true" />
        </UiButton>
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          title="Удалить роль"
          @click="remove"
          >Удалить</UiButton
        >
      </UiInline>
    </header>

    <nav class="tabs" role="tablist" aria-label="Разделы настроек роли">
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'profile'"
        :class="{ active: activeTab === 'profile' }"
        @click="activeTab = 'profile'"
      >
        Профиль
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'prompt'"
        :class="{ active: activeTab === 'prompt' }"
        @click="activeTab = 'prompt'"
      >
        Промпт
        <span v-if="draft.prompt.trim()" class="tab-dot" aria-hidden="true" />
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'agent'"
        :class="{ active: activeTab === 'agent' }"
        @click="activeTab = 'agent'"
      >
        Агент и модель
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'resources'"
        :class="{ active: activeTab === 'resources' }"
        @click="activeTab = 'resources'"
      >
        Навыки и MCP
        <span v-if="resourceSummary" class="tab-meta">{{ resourceSummary }}</span>
      </button>
    </nav>

    <div v-if="activeTab === 'profile'" class="tab-pane">
      <div class="two-col">
        <UiField v-slot="{ control }" label="название роли">
          <UiControl
            v-bind="control"
            :value="draft.name"
            :maxlength="ROLE_LIMITS.name"
            :disabled="busy"
            placeholder="Например: Ревьюер кода"
            @input="draft.name = ($event.target as HTMLInputElement).value"
          />
        </UiField>
        <UiField v-slot="{ control }" label="имя в чате (необязательно)">
          <UiControl
            v-bind="control"
            :value="draft.displayName"
            :maxlength="ROLE_LIMITS.displayName"
            :disabled="busy"
            placeholder="Например: Алиса — по умолчанию название роли"
            @input="draft.displayName = ($event.target as HTMLInputElement).value"
          />
        </UiField>
      </div>
      <UiField v-slot="{ control }" label="описание">
        <UiControl
          v-bind="control"
          :value="draft.description"
          :maxlength="ROLE_LIMITS.description"
          :disabled="busy"
          placeholder="Когда выбирать эту роль"
          @input="draft.description = ($event.target as HTMLInputElement).value"
        />
      </UiField>
      <UiField label="аватар">
        <RoleAvatarPicker
          v-model="draft.avatar"
          :name="previewTitle"
          :fallback-icon="currentAgent?.icon"
          :disabled="busy"
        />
      </UiField>
    </div>

    <div v-else-if="activeTab === 'prompt'" class="tab-pane">
      <UiField v-slot="{ control }" label="промпт роли">
        <textarea
          ref="promptEl"
          v-bind="control"
          class="prompt-area"
          :value="draft.prompt"
          :maxlength="ROLE_LIMITS.prompt"
          :disabled="busy"
          rows="10"
          placeholder="Дополнительные инструкции для этого чата"
          @input="draft.prompt = ($event.target as HTMLTextAreaElement).value"
        />
        <div class="prompt-foot">
          <span class="control-hint">
            {{
              draft.template
                ? "Режим шаблона: промпт собирает системный контекст роли."
                : "Добавляется к системному промпту агента; пустое поле ничего не меняет."
            }}
          </span>
          <span class="counter">{{ draft.prompt.length }} / {{ ROLE_LIMITS.prompt }}</span>
        </div>
      </UiField>

      <label class="choice template">
        <UiControl
          type="checkbox"
          :checked="draft.template"
          :disabled="busy"
          aria-label="Шаблонизировать контекст роли"
          @change="draft.template = ($event.target as HTMLInputElement).checked"
        />
        <span>
          <strong>Шаблонизировать контекст</strong>
          <small>
            Включает подстановки контекста Projector. Без <code>{system}</code> базовый промпт
            агента не добавляется. У внешних агентов доступны <code>{role}</code>,
            <code>{project}</code> и <code>{skills}</code>.
          </small>
        </span>
      </label>

      <div v-if="draft.template" class="token-bar">
        <span class="token-label">Вставить переменную:</span>
        <div class="token-chips">
          <button
            v-for="token in TEMPLATE_TOKENS"
            :key="token"
            type="button"
            class="token-chip"
            :disabled="busy"
            @click="insertToken(token)"
          >
            {{ token }}
          </button>
        </div>
      </div>
    </div>

    <div v-else-if="activeTab === 'agent'" class="tab-pane">
      <UiField v-slot="{ control }" label="роутер (автовыбор агента и модели)">
        <UiControl
          as="select"
          v-bind="control"
          v-model="draft.routerId"
          :disabled="busy"
          data-testid="role-router-select"
        >
          <option value="">Выключен — фиксированный агент</option>
          <option
            v-if="draft.routerId && !routers.some((r) => r.id === draft.routerId)"
            :value="draft.routerId"
          >
            Роутер не найден · {{ draft.routerId }}
          </option>
          <option v-for="router in routers" :key="router.id" :value="router.id">
            {{ router.name }}
          </option>
        </UiControl>
      </UiField>
      <UiHint v-if="draft.routerId">
        При запуске задачи роутер выберет доступного исполнителя. Фиксированный агент используется
        только если роутер отключить.
      </UiHint>
      <UiField v-if="!draft.routerId" v-slot="{ control }" label="агент">
        <UiControl
          as="select"
          v-bind="control"
          :value="draft.agent"
          :disabled="busy"
          @change="chooseAgent"
        >
          <option v-if="!agentAvailable" :value="draft.agent">
            Агент недоступен · {{ draft.agent }}
          </option>
          <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
            {{ agent.title }}{{ agent.builtin ? " — встроенный" : "" }}
          </option>
        </UiControl>
      </UiField>
      <UiLoader v-if="!draft.routerId && loading" class="note" size="sm"
        >Читаю настройки агента…</UiLoader
      >
      <div v-else-if="!draft.routerId && controls.length" class="two-col">
        <UiField
          v-for="control in controls"
          :key="control.id"
          v-slot="{ control: field }"
          :label="control.name"
        >
          <UiControl
            as="select"
            v-bind="field"
            :value="valueOf(control)"
            :disabled="busy"
            @change="chooseControl(control, $event)"
          >
            <option value="">По умолчанию агента</option>
            <option v-for="option in optionsFor(control)" :key="option.value" :value="option.value">
              {{ option.name }}
            </option>
          </UiControl>
          <template v-if="control.description">
            <span class="control-hint">{{ control.description }}</span>
          </template>
        </UiField>
      </div>
      <p v-else-if="!draft.routerId && !error" class="note">
        У этого агента нет дополнительных настроек: чат начнётся с его умолчаний.
      </p>
    </div>

    <div v-else class="tab-pane">
      <div class="resource-group">
        <UiField v-slot="{ control }" label="навыки и команды">
          <UiControl as="select" v-bind="control" v-model="draft.skillsMode" :disabled="busy">
            <option value="all">Все доступные</option>
            <option value="some">Только выбранные ({{ draft.skills.length }})</option>
            <option value="none">Не добавлять</option>
          </UiControl>
        </UiField>
        <UiLoader v-if="resourcesLoading" class="note" size="sm">Читаю навыки и MCP…</UiLoader>
        <div v-else-if="draft.skillsMode === 'some'" class="choices-box">
          <UiControl
            v-if="resources.skills.length > 5"
            v-model="skillFilter"
            type="search"
            placeholder="Фильтр навыков…"
            aria-label="Фильтр навыков"
          />
          <div class="choices">
            <label v-for="skill in skillChoices()" :key="skill.name" class="choice">
              <UiControl
                type="checkbox"
                :checked="draft.skills.includes(skill.name)"
                :disabled="busy"
                :aria-label="`Навык ${skill.name}`"
                @change="toggleSkill(skill.name, $event)"
              />
              <span>
                <strong>{{ skill.name }}</strong>
                <small
                  >{{ skill.kind === "command" ? "команда" : "навык" }} ·
                  {{ sourceLabel(skill.source) }} · {{ skill.description }}</small
                >
              </span>
            </label>
            <p v-if="!skillChoices().length" class="note">Подходящих навыков не найдено.</p>
          </div>
        </div>
      </div>

      <div class="resource-group">
        <UiField v-slot="{ control }" label="MCP-серверы">
          <UiControl as="select" v-bind="control" v-model="draft.mcpMode" :disabled="busy">
            <option value="all">Все настроенные</option>
            <option value="some">Только выбранные ({{ draft.mcp.length }})</option>
            <option value="none">Не подключать</option>
          </UiControl>
        </UiField>
        <div v-if="draft.mcpMode === 'some' && !resourcesLoading" class="choices-box">
          <UiControl
            v-if="resources.mcp.length > 5"
            v-model="mcpFilter"
            type="search"
            placeholder="Фильтр MCP-серверов…"
            aria-label="Фильтр MCP-серверов"
          />
          <div class="choices">
            <label v-for="server in mcpChoices()" :key="server.name" class="choice">
              <UiControl
                type="checkbox"
                :checked="draft.mcp.includes(server.name)"
                :disabled="busy"
                :aria-label="`MCP-сервер ${server.name}`"
                @change="toggleMcp(server.name, $event)"
              />
              <span>
                <strong>{{ server.name }}</strong>
                <small
                  >{{ server.source === "project" ? "проект" : "пользователь" }} ·
                  {{ server.kind }}</small
                >
              </span>
            </label>
            <p v-if="!mcpChoices().length" class="note">MCP-серверы не настроены.</p>
          </div>
        </div>
      </div>
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiHint class="footer-hint">
      Роль применяется при создании нового чата и сохраняется снимком — правка роли не меняет уже
      начатые чаты.
    </UiHint>
  </UiCard>
</template>

<style scoped>
.role {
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
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: var(--sp-3);
}
.prompt-area {
  width: 100%;
  min-height: 180px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  font: var(--fs-xs) / 1.5 var(--mono);
  resize: vertical;
  box-sizing: border-box;
}
.prompt-area:focus {
  outline: none;
  border-color: var(--line-strong);
}
.prompt-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.counter {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  flex-shrink: 0;
}
.token-bar {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.token-label {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.token-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}
.token-chip {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--text);
  font: var(--fs-2xs) var(--mono);
  cursor: pointer;
}
.token-chip:hover:not(:disabled) {
  border-color: var(--line-strong);
  background: var(--active);
}
.resource-group {
  display: grid;
  gap: var(--sp-2);
}
.choices-box {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.choices {
  display: grid;
  gap: var(--sp-2);
  max-height: 220px;
  overflow-y: auto;
}
.choice {
  display: flex;
  gap: var(--sp-2);
  align-items: flex-start;
  cursor: pointer;
}
.choice :deep(input) {
  margin-top: 2px;
}
.choice strong {
  display: block;
  font-weight: 500;
  font-size: var(--fs-xs);
}
.choice small {
  display: block;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.choice code {
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--text);
}
.note {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.control-hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.template {
  padding: var(--sp-1) 0;
}
.footer-hint {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
