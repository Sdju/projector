<script setup lang="ts">
import { computed } from "vue";
import {
  ROUTER_LIMITS,
  type AgentRouter,
  type AgentRouterOption,
  type AgentRouterTier,
  type AgentTaskComplexity,
} from "@ai-projector/core/modules/agent-router/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";

const props = defineProps<{
  options: AgentRouterOption[];
  availableRouters: AgentRouter[];
  agents: Array<{ backend: string; title: string }>;
  currentRouterId: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  update: [options: AgentRouterOption[]];
}>();

const selectableRouters = computed(() =>
  props.availableRouters.filter((item) => item.id !== props.currentRouterId),
);

function clone(): AgentRouterOption[] {
  return props.options.map((opt) => ({
    ...opt,
    ...(opt.selection ? { selection: { ...opt.selection } } : {}),
    ...(opt.when ? { when: { ...opt.when } } : {}),
  }));
}

function targetModeOf(opt: AgentRouterOption): "router" | "agent" | "tier" {
  if (opt.routerId) return "router";
  if (opt.backend) return "agent";
  return "tier";
}

function addOption() {
  if (props.options.length >= ROUTER_LIMITS.options) return;
  const list = clone();
  let index = list.length + 1;
  while (list.some((item) => item.id === `opt-${index}`)) index++;
  const firstRouter = selectableRouters.value[0];
  list.push(
    firstRouter
      ? { id: `opt-${index}`, name: firstRouter.name, enabled: true, routerId: firstRouter.id }
      : { id: `opt-${index}`, name: `Вариант ${index}`, enabled: true, tier: "balanced" },
  );
  emit("update", list);
}

function removeOption(index: number) {
  const list = clone();
  list.splice(index, 1);
  emit("update", list);
}

function moveOption(index: number, offset: number) {
  const to = index + offset;
  if (to < 0 || to >= props.options.length) return;
  const list = clone();
  const [item] = list.splice(index, 1);
  list.splice(to, 0, item!);
  emit("update", list);
}

function patchOption(index: number, patch: Partial<AgentRouterOption>) {
  const list = clone();
  const current = list[index];
  if (!current) return;
  list[index] = { ...current, ...patch };
  emit("update", list);
}

function changeMode(index: number, mode: "router" | "agent" | "tier") {
  const list = clone();
  const current = list[index];
  if (!current) return;
  delete current.routerId;
  delete current.backend;
  delete current.selection;
  delete current.tier;
  if (mode === "router") {
    const first = selectableRouters.value[0];
    if (first) current.routerId = first.id;
    else current.tier = "balanced";
  } else if (mode === "agent") {
    current.backend = props.agents[0]?.backend ?? "projector";
  } else {
    current.tier = "balanced";
  }
  emit("update", list);
}

function changeComplexity(index: number, value: string) {
  const list = clone();
  const current = list[index];
  if (!current) return;
  const nextWhen = { ...(current.when ?? {}) };
  if (value) nextWhen.complexity = [value as AgentTaskComplexity];
  else delete nextWhen.complexity;
  current.when = Object.keys(nextWhen).length ? nextWhen : undefined;
  emit("update", list);
}

function changePatterns(index: number, text: string) {
  const list = clone();
  const current = list[index];
  if (!current) return;
  const patterns = text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const nextWhen = { ...(current.when ?? {}) };
  if (patterns.length) nextWhen.patterns = patterns;
  else delete nextWhen.patterns;
  current.when = Object.keys(nextWhen).length ? nextWhen : undefined;
  emit("update", list);
}
</script>

<template>
  <div class="options-wrap" data-testid="router-options-editor">
    <div class="bar">
      <p class="hint-lead">
        Проверяются сверху вниз в порядке приоритета. Сначала срабатывают совпавшие по условию, при
        недоступности — следующий вариант.
      </p>
      <UiButton
        appearance="outline"
        size="sm"
        :disabled="busy || options.length >= ROUTER_LIMITS.options"
        @click="addOption"
      >
        <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
        Добавить вариант
      </UiButton>
    </div>

    <div
      v-for="(opt, index) in options"
      :key="opt.id"
      class="opt-card"
      :class="{ off: !opt.enabled }"
      :data-option-id="opt.id"
    >
      <div class="opt-head">
        <label class="opt-title">
          <input
            type="checkbox"
            :checked="opt.enabled"
            :disabled="busy"
            @change="patchOption(index, { enabled: ($event.target as HTMLInputElement).checked })"
          />
          <span class="opt-num">{{ index + 1 }}</span>
          <span class="opt-name">{{ opt.name }}</span>
        </label>
        <UiInline :gap="1">
          <UiButton
            shape="icon"
            size="sm"
            title="Выше в приоритете"
            :disabled="busy || index === 0"
            @click="moveOption(index, -1)"
          >
            <ProjectorIcon name="arrow-up" class="ico" aria-hidden="true" />
          </UiButton>
          <UiButton
            shape="icon"
            size="sm"
            title="Ниже в приоритете"
            :disabled="busy || index === options.length - 1"
            @click="moveOption(index, 1)"
          >
            <ProjectorIcon name="arrow-down" class="ico" aria-hidden="true" />
          </UiButton>
          <UiButton
            shape="icon"
            size="sm"
            tone="danger"
            title="Удалить вариант"
            :disabled="busy"
            @click="removeOption(index)"
          >
            <ProjectorIcon name="trash-2" class="ico" aria-hidden="true" />
          </UiButton>
        </UiInline>
      </div>

      <div class="grid-2">
        <UiField v-slot="{ control }" label="Название">
          <UiControl
            v-bind="control"
            :value="opt.name"
            :disabled="busy"
            @input="patchOption(index, { name: ($event.target as HTMLInputElement).value })"
          />
        </UiField>
        <UiField v-slot="{ control }" label="Тип цели">
          <UiControl
            as="select"
            v-bind="control"
            :value="targetModeOf(opt)"
            :disabled="busy"
            @change="
              changeMode(
                index,
                ($event.target as HTMLSelectElement).value as 'router' | 'agent' | 'tier',
              )
            "
          >
            <option value="tier">Автоподбор по уровню</option>
            <option value="router" :disabled="!selectableRouters.length">Другой роутер</option>
            <option value="agent">Конкретный агент</option>
          </UiControl>
        </UiField>
        <UiField v-if="targetModeOf(opt) === 'router'" v-slot="{ control }" label="Роутер">
          <UiControl
            as="select"
            v-bind="control"
            :value="opt.routerId ?? ''"
            :disabled="busy"
            @change="patchOption(index, { routerId: ($event.target as HTMLSelectElement).value })"
          >
            <option v-for="r in selectableRouters" :key="r.id" :value="r.id">
              {{ r.name }} ({{ r.strategy }})
            </option>
          </UiControl>
        </UiField>
        <UiField v-else-if="targetModeOf(opt) === 'agent'" v-slot="{ control }" label="Агент">
          <UiControl
            as="select"
            v-bind="control"
            :value="opt.backend ?? ''"
            :disabled="busy"
            @change="patchOption(index, { backend: ($event.target as HTMLSelectElement).value })"
          >
            <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
              {{ agent.title }}
            </option>
          </UiControl>
        </UiField>
        <UiField v-else v-slot="{ control }" label="Уровень (tier)">
          <UiControl
            as="select"
            v-bind="control"
            :value="opt.tier ?? 'balanced'"
            :disabled="busy"
            @change="
              patchOption(index, {
                tier: ($event.target as HTMLSelectElement).value as AgentRouterTier,
              })
            "
          >
            <option value="fast">Fast — быстрая</option>
            <option value="balanced">Balanced — сбалансированная</option>
            <option value="deep">Deep — глубокая</option>
          </UiControl>
        </UiField>
        <UiField v-slot="{ control }" label="Сложность задачи">
          <UiControl
            as="select"
            v-bind="control"
            :value="opt.when?.complexity?.[0] ?? ''"
            :disabled="busy"
            @change="changeComplexity(index, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Любая</option>
            <option value="low">Low — простая</option>
            <option value="medium">Medium — средняя</option>
            <option value="high">High — сложная</option>
          </UiControl>
        </UiField>
      </div>

      <UiField v-slot="{ control }" label="Ключевые слова (через запятую)">
        <UiControl
          v-bind="control"
          :value="(opt.when?.patterns ?? []).join(', ')"
          :disabled="busy"
          placeholder="ревью, архитектура, diff"
          @input="changePatterns(index, ($event.target as HTMLInputElement).value)"
        />
      </UiField>
    </div>

    <UiHint v-if="!options.length">
      Вариантов пока нет. Добавьте вложенные роутеры или уровни автоподбора и отсортируйте их
      порядок.
    </UiHint>
  </div>
</template>

<style scoped>
.options-wrap {
  display: grid;
  gap: var(--sp-3);
}
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.hint-lead {
  margin: 0;
  flex: 1;
  min-width: 200px;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.opt-card {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.opt-card.off {
  opacity: 0.6;
}
.opt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.opt-title {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
  cursor: pointer;
}
.opt-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 600;
  flex-shrink: 0;
}
.opt-name {
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
  align-items: start;
}
.ico {
  width: 13px;
  height: 13px;
}
@media (max-width: 640px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
