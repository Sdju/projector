<script setup lang="ts">
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import { ref } from "vue";
import type { RoleMcpServer, RoleResources, RoleSkill } from "../model/resources.ts";
import type { RoleDraft } from "../model/role-draft.ts";
import { mcpChoicesOf, skillChoicesOf } from "../model/role-draft.ts";

const props = defineProps<{
  draft: RoleDraft;
  resources: RoleResources;
  resourcesLoading: boolean;
  busy: boolean;
}>();

const SOURCE_LABELS = { user: "личный", project: "проект", system: "встроенный" } as const;
const sourceLabel = (source: RoleSkill["source"]) => SOURCE_LABELS[source];
const skillFilter = ref("");
const mcpFilter = ref("");

function skillChoices(): RoleSkill[] {
  return skillChoicesOf(props.resources, props.draft, skillFilter.value);
}

function mcpChoices(): RoleMcpServer[] {
  return mcpChoicesOf(props.resources, props.draft, mcpFilter.value);
}

function toggleSkill(name: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  props.draft.skills = checked
    ? [...new Set([...props.draft.skills, name])]
    : props.draft.skills.filter((item) => item !== name);
}

function toggleMcp(name: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  props.draft.mcp = checked
    ? [...new Set([...props.draft.mcp, name])]
    : props.draft.mcp.filter((item) => item !== name);
}
</script>

<template>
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
</template>

<style scoped>
.resource-group {
  display: grid;
  gap: var(--sp-2);
}
.note {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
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
</style>
