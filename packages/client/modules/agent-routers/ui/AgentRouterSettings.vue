<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import {
  copyAgentRouter,
  ROUTER_LIMITS,
  type AgentRouteDecision,
  type AgentRouter,
  type AgentRouterCandidate,
  type AgentRouterOption,
  type AgentRouterRule,
  type AgentRouterStrategy,
  type AgentRouterTier,
  type AgentTaskComplexity,
} from "@ai-projector/core/modules/agent-router/index.ts";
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
import AgentRouterOptionsEditor from "./AgentRouterOptionsEditor.vue";
import { useAgentRouters, type RouterControl } from "../model/routers.ts";

type EditorTab = "options" | "candidates" | "general" | "rules" | "preview";

const {
  routers,
  loaded,
  busy,
  notice,
  error,
  agents,
  load,
  create,
  save,
  remove,
  reset,
  preview,
  controlsFor,
} = useAgentRouters();

const selectedId = ref("");
const creating = ref(false);
const activeTab = ref<EditorTab>("options");
const controlsCache = reactive<Record<string, RouterControl[]>>({});

const draft = reactive<{
  name: string;
  description: string;
  strategy: AgentRouterStrategy;
  unknownQuota: "allow" | "skip";
  cooldownSeconds: number;
  autoDiscover: boolean;
  candidates: AgentRouterCandidate[];
  options: AgentRouterOption[];
  rules: AgentRouterRule[];
}>({
  name: "",
  description: "",
  strategy: "smart",
  unknownQuota: "allow",
  cooldownSeconds: 120,
  autoDiscover: false,
  candidates: [],
  options: [],
  rules: [],
});

const previewMessage = ref("Проведи ревью изменений и найди потенциальные баги");
const previewHasImages = ref(false);
const previewFileCount = ref(0);
const previewBusy = ref(false);
const previewError = ref("");
const previewResult = ref<AgentRouteDecision | null>(null);

const selectedRouter = computed(() => routers.value.find((item) => item.id === selectedId.value));
const editing = computed(() => creating.value || Boolean(selectedRouter.value));
const hasOptionsTab = computed(() =>
  Boolean(selectedRouter.value?.builtin || draft.options.length),
);

const STRATEGY_LABEL: Record<AgentRouterStrategy, string> = {
  smart: "Smart",
  priority: "Priority",
  cheapest: "Cheapest",
  quota: "Quota",
};

async function ensureControls(backend: string) {
  if (!backend || controlsCache[backend]) return;
  controlsCache[backend] = await controlsFor(backend);
}

function modelControlOf(backend: string): RouterControl | undefined {
  const list = controlsCache[backend] ?? [];
  return list.find((item) => item.id === "provider") ?? list.find((item) => item.id === "model");
}

function loadDraftFrom(router: AgentRouter) {
  const copy = copyAgentRouter(router);
  draft.name = copy.name;
  draft.description = copy.description ?? "";
  draft.strategy = copy.strategy;
  draft.unknownQuota = copy.unknownQuota ?? "allow";
  draft.cooldownSeconds = copy.cooldownSeconds ?? 120;
  draft.autoDiscover = copy.autoDiscover === true;
  draft.candidates = copy.candidates;
  draft.options = copy.options ?? [];
  draft.rules = copy.rules ?? [];
  previewResult.value = null;
  previewError.value = "";
  activeTab.value = copy.builtin || copy.options?.length ? "options" : "candidates";
  for (const candidate of copy.candidates) void ensureControls(candidate.backend);
}

watch(
  selectedRouter,
  (router) => {
    if (router && !creating.value) loadDraftFrom(router);
  },
  { immediate: true },
);

function backToList() {
  creating.value = false;
  selectedId.value = "";
}

async function startCreate() {
  creating.value = true;
  selectedId.value = "";
  const defaultBackend = agents.value[0]?.backend ?? "projector";
  await ensureControls(defaultBackend);
  const control = modelControlOf(defaultBackend);
  const initialSelection: Record<string, string> = {};
  if (control?.current) initialSelection[control.id] = control.current;
  draft.name = "Новый роутер";
  draft.description = "";
  draft.strategy = "smart";
  draft.unknownQuota = "allow";
  draft.cooldownSeconds = 120;
  draft.autoDiscover = false;
  draft.candidates = [
    {
      id: "cand-1",
      backend: defaultBackend,
      ...(Object.keys(initialSelection).length ? { selection: initialSelection } : {}),
      tier: "balanced",
    },
  ];
  draft.options = [];
  draft.rules = [];
  previewResult.value = null;
  previewError.value = "";
  activeTab.value = "candidates";
}

function openRouter(id: string) {
  creating.value = false;
  selectedId.value = id;
}

function nextCandidateId(): string {
  for (let index = draft.candidates.length + 1; ; index++) {
    const id = `cand-${index}`;
    if (!draft.candidates.some((item) => item.id === id)) return id;
  }
}

async function addCandidate() {
  if (draft.candidates.length >= ROUTER_LIMITS.candidates) return;
  const defaultBackend = agents.value[0]?.backend ?? "projector";
  await ensureControls(defaultBackend);
  const control = modelControlOf(defaultBackend);
  const used = new Set(draft.candidates.map((item) => item.selection?.provider ?? ""));
  const nextOption =
    control?.options.find((opt) => !used.has(opt.value))?.value ?? control?.current;
  draft.candidates.push({
    id: nextCandidateId(),
    backend: defaultBackend,
    ...(control && nextOption ? { selection: { [control.id]: nextOption } } : {}),
    tier: "balanced",
  });
}

function removeCandidate(index: number) {
  if (draft.candidates.length <= 1 && !hasOptionsTab.value) return;
  draft.candidates.splice(index, 1);
}

function moveCandidate(index: number, offset: number) {
  const to = index + offset;
  if (to < 0 || to >= draft.candidates.length) return;
  const [item] = draft.candidates.splice(index, 1);
  draft.candidates.splice(to, 0, item!);
}

async function changeCandidateBackend(index: number, backend: string) {
  await ensureControls(backend);
  const control = modelControlOf(backend);
  const candidate = draft.candidates[index];
  if (!candidate) return;
  candidate.backend = backend;
  candidate.selection = control?.current ? { [control.id]: control.current } : undefined;
}

function changeCandidateModel(index: number, value: string) {
  const candidate = draft.candidates[index];
  if (!candidate) return;
  const control = modelControlOf(candidate.backend);
  const key = control?.id ?? (candidate.backend === "projector" ? "provider" : "model");
  candidate.selection = value ? { ...(candidate.selection ?? {}), [key]: value } : undefined;
}

function candidateModelValue(candidate: AgentRouterCandidate): string {
  const control = modelControlOf(candidate.backend);
  if (control) return candidate.selection?.[control.id] ?? "";
  return candidate.selection?.provider ?? candidate.selection?.model ?? "";
}

function changeCandidateTags(index: number, text: string) {
  const candidate = draft.candidates[index];
  if (!candidate) return;
  const tags = text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  candidate.tags = tags.length ? tags : undefined;
}

function addRule() {
  if (draft.rules.length >= ROUTER_LIMITS.rules) return;
  draft.rules.push({
    id: `rule-${draft.rules.length + 1}`,
    name: "",
    when: { patterns: ["ревью"] },
    prefer: { tiers: ["deep"] },
  });
}

function removeRule(index: number) {
  draft.rules.splice(index, 1);
}

function updateRulePatterns(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  const patterns = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  rule.when = { ...rule.when, patterns: patterns.length ? patterns : undefined };
}

function updateRuleComplexity(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  rule.when = { ...rule.when, complexity: value ? [value as AgentTaskComplexity] : undefined };
}

function updateRulePreferTier(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  rule.prefer = { ...rule.prefer, tiers: value ? [value as AgentRouterTier] : undefined };
}

function updateRulePreferBackend(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  rule.prefer = { ...rule.prefer, backends: value ? [value] : undefined };
}

function buildPayload(): Partial<AgentRouter> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || undefined,
    strategy: draft.strategy,
    unknownQuota: draft.unknownQuota,
    cooldownSeconds: Number.isFinite(draft.cooldownSeconds) ? draft.cooldownSeconds : 120,
    ...(draft.autoDiscover ? { autoDiscover: true } : {}),
    candidates: draft.candidates.map((item) => ({
      ...item,
      selection: item.selection ? { ...item.selection } : undefined,
      tags: item.tags ? [...item.tags] : undefined,
    })),
    ...(draft.options.length ? { options: draft.options } : {}),
    rules: draft.rules.length ? draft.rules : undefined,
  };
}

async function submit() {
  const payload = buildPayload();
  if (creating.value || !selectedId.value) {
    const res = await create(payload);
    creating.value = false;
    if (res.created) selectedId.value = res.created.id;
  } else {
    await save(selectedId.value, payload);
  }
}

async function deleteSelected() {
  if (!selectedId.value) return;
  await remove(selectedId.value);
  backToList();
}

async function resetSelected() {
  if (!selectedId.value) return;
  await reset(selectedId.value);
  if (selectedRouter.value) loadDraftFrom(selectedRouter.value);
}

async function runPreview() {
  previewBusy.value = true;
  previewError.value = "";
  try {
    const res = await preview({
      router: { ...buildPayload(), id: selectedId.value || "router-preview" },
      message: previewMessage.value,
      hasImages: previewHasImages.value,
      fileCount: previewFileCount.value,
    });
    previewResult.value = res.decision;
  } catch (err) {
    previewResult.value = null;
    previewError.value = err instanceof Error ? err.message : "Не удалось проверить роутер";
  } finally {
    previewBusy.value = false;
  }
}

onMounted(() => void load().catch(() => undefined));
</script>

<template>
  <section class="routers-root" data-testid="agent-routers-settings">
    <UiMessage v-if="error" tone="danger">{{ error }}</UiMessage>
    <UiMessage v-else-if="notice">{{ notice }}</UiMessage>
    <UiLoader v-if="!loaded" size="sm">Читаю роутеры…</UiLoader>

    <template v-else-if="!editing">
      <div class="overview-head">
        <div>
          <h3>Профили маршрутизации</h3>
          <p class="summary">
            Откройте роутер, чтобы настроить приоритет вариантов, кандидатов, правила и проверить
            выбор на задаче.
          </p>
        </div>
        <UiButton appearance="solid" size="sm" :disabled="busy" @click="startCreate">
          <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
          Новый роутер
        </UiButton>
      </div>

      <div class="router-grid">
        <button
          v-for="item in routers"
          :key="item.id"
          type="button"
          class="router-tile"
          @click="openRouter(item.id)"
        >
          <span class="tile-icon">
            <ProjectorIcon
              :name="item.builtin ? 'sparkles' : 'git-branch'"
              class="ico-lg"
              aria-hidden="true"
            />
          </span>
          <span class="tile-copy">
            <span class="tile-head">
              <span class="tile-title">{{ item.name }}</span>
              <UiBadge v-if="item.builtin">встроенный</UiBadge>
            </span>
            <span class="tile-sub">
              {{ STRATEGY_LABEL[item.strategy] }} ·
              {{
                item.options?.length
                  ? `${item.options.length} вар.`
                  : `${item.candidates.length} канд.`
              }}
            </span>
            <span v-if="item.description" class="tile-desc">{{ item.description }}</span>
          </span>
          <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
        </button>
      </div>
    </template>

    <UiCard v-else class="editor-card">
      <div class="editor-head">
        <div class="editor-title">
          <UiButton appearance="quiet" size="sm" :disabled="busy" @click="backToList">
            <ProjectorIcon name="arrow-left" class="ico" aria-hidden="true" />
            Все роутеры
          </UiButton>
          <h3>{{ creating ? "Новый роутер" : draft.name || selectedId }}</h3>
          <UiBadge v-if="selectedRouter?.builtin">встроенный</UiBadge>
        </div>
        <UiInline :gap="2">
          <UiButton
            v-if="!creating && selectedRouter?.builtin"
            appearance="quiet"
            size="sm"
            :disabled="busy"
            @click="resetSelected"
            >Сбросить</UiButton
          >
          <UiButton
            v-else-if="!creating && selectedId"
            appearance="quiet"
            size="sm"
            tone="danger"
            :disabled="busy"
            @click="deleteSelected"
            >Удалить</UiButton
          >
          <UiButton
            appearance="solid"
            size="sm"
            :disabled="busy || !draft.name.trim()"
            @click="submit"
            >Сохранить</UiButton
          >
        </UiInline>
      </div>

      <div class="tabs" role="tablist">
        <button
          v-if="hasOptionsTab"
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === 'options' }"
          @click="activeTab = 'options'"
        >
          Варианты ({{ draft.options.length }})
        </button>
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === 'candidates' }"
          @click="activeTab = 'candidates'"
        >
          Кандидаты ({{ draft.candidates.length }})
        </button>
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === 'general' }"
          @click="activeTab = 'general'"
        >
          Основное
        </button>
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === 'rules' }"
          @click="activeTab = 'rules'"
        >
          Правила ({{ draft.rules.length }})
        </button>
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === 'preview' }"
          @click="activeTab = 'preview'"
        >
          Проверка
        </button>
      </div>

      <div v-if="activeTab === 'options'" class="tab-pane">
        <AgentRouterOptionsEditor
          :options="draft.options"
          :available-routers="routers"
          :agents="agents"
          :current-router-id="selectedId"
          :busy="busy"
          @update="draft.options = $event"
        />
      </div>

      <div v-else-if="activeTab === 'candidates'" class="tab-pane">
        <div class="bar">
          <p class="summary">
            Исполнители (любой агент или модель Projector), из которых роутер выбирает цель.
          </p>
          <UiButton
            appearance="outline"
            size="sm"
            :disabled="busy || draft.candidates.length >= ROUTER_LIMITS.candidates"
            @click="addCandidate"
          >
            <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
            Добавить кандидата
          </UiButton>
        </div>

        <UiHint v-if="!draft.candidates.length && draft.autoDiscover">
          Явные кандидаты не заданы — включён автоподбор из всех доступных агентов и моделей
          провайдеров.
        </UiHint>

        <div
          v-for="(candidate, index) in draft.candidates"
          :key="candidate.id"
          class="sub-card"
          :data-candidate-id="candidate.id"
        >
          <div class="sub-head">
            <strong>{{ index + 1 }}. {{ candidate.id }}</strong>
            <UiInline :gap="1">
              <UiButton
                shape="icon"
                size="sm"
                title="Выше"
                :disabled="busy || index === 0"
                @click="moveCandidate(index, -1)"
              >
                <ProjectorIcon name="arrow-up" class="ico" aria-hidden="true" />
              </UiButton>
              <UiButton
                shape="icon"
                size="sm"
                title="Ниже"
                :disabled="busy || index === draft.candidates.length - 1"
                @click="moveCandidate(index, 1)"
              >
                <ProjectorIcon name="arrow-down" class="ico" aria-hidden="true" />
              </UiButton>
              <UiButton
                shape="icon"
                size="sm"
                tone="danger"
                title="Удалить"
                :disabled="busy || (draft.candidates.length <= 1 && !hasOptionsTab)"
                @click="removeCandidate(index)"
              >
                <ProjectorIcon name="trash-2" class="ico" aria-hidden="true" />
              </UiButton>
            </UiInline>
          </div>
          <div class="grid-2">
            <UiField v-slot="{ control }" label="Агент">
              <UiControl
                as="select"
                v-bind="control"
                :value="candidate.backend"
                :disabled="busy"
                @change="changeCandidateBackend(index, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
                  {{ agent.title }}
                </option>
              </UiControl>
            </UiField>
            <UiField v-slot="{ control }" label="Модель / провайдер">
              <UiControl
                v-if="modelControlOf(candidate.backend)?.options.length"
                as="select"
                v-bind="control"
                :value="candidateModelValue(candidate)"
                :disabled="busy"
                @change="changeCandidateModel(index, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">По умолчанию агента</option>
                <option
                  v-for="opt in modelControlOf(candidate.backend)?.options ?? []"
                  :key="opt.value"
                  :value="opt.value"
                >
                  {{ opt.name }}
                </option>
              </UiControl>
              <UiControl
                v-else
                v-bind="control"
                :value="candidateModelValue(candidate)"
                :disabled="busy"
                placeholder="provider:model"
                @input="changeCandidateModel(index, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
            <UiField v-slot="{ control }" label="Уровень (tier)">
              <UiControl as="select" v-bind="control" v-model="candidate.tier" :disabled="busy">
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="deep">Deep</option>
              </UiControl>
            </UiField>
            <UiField v-slot="{ control }" label="Мин. квота, %">
              <UiControl
                v-bind="control"
                type="number"
                min="0"
                max="100"
                :value="candidate.minRemainingPercent ?? ''"
                :disabled="busy"
                placeholder="любой остаток"
                @input="
                  candidate.minRemainingPercent =
                    ($event.target as HTMLInputElement).value === ''
                      ? undefined
                      : ($event.target as HTMLInputElement).valueAsNumber
                "
              />
            </UiField>
            <UiField v-slot="{ control }" label="Теги (через запятую)">
              <UiControl
                v-bind="control"
                :value="(candidate.tags ?? []).join(', ')"
                :disabled="busy"
                placeholder="review, code, vision"
                @input="changeCandidateTags(index, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
            <UiField v-slot="{ control }" label="ID квоты (если отличается)">
              <UiControl
                v-bind="control"
                :value="candidate.quotaModelId ?? ''"
                :disabled="busy"
                placeholder="опционально"
                @input="
                  candidate.quotaModelId =
                    ($event.target as HTMLInputElement).value.trim() || undefined
                "
              />
            </UiField>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'general'" class="tab-pane">
        <div class="grid-2">
          <UiField v-slot="{ control }" label="Название">
            <UiControl
              v-bind="control"
              v-model="draft.name"
              :disabled="busy"
              placeholder="Smart Review"
            />
          </UiField>
          <UiField v-slot="{ control }" label="Стратегия">
            <UiControl as="select" v-bind="control" v-model="draft.strategy" :disabled="busy">
              <option value="smart">Smart — автоподбор по сложности и квотам</option>
              <option value="priority">Priority — строгий порядок</option>
              <option value="cheapest">Cheapest — минимальная цена</option>
              <option value="quota">Quota — максимум остатка квоты</option>
            </UiControl>
          </UiField>
        </div>

        <UiField v-slot="{ control }" label="Описание">
          <UiControl
            v-bind="control"
            v-model="draft.description"
            :disabled="busy"
            placeholder="Для каких задач предназначен роутер"
          />
        </UiField>

        <div class="grid-2">
          <UiField v-slot="{ control }" label="Неизвестная квота">
            <UiControl as="select" v-bind="control" v-model="draft.unknownQuota" :disabled="busy">
              <option value="allow">Оставить кандидата</option>
              <option value="skip">Пропустить кандидата</option>
            </UiControl>
          </UiField>
          <UiField v-slot="{ control }" label="Cooldown после лимита, сек">
            <UiControl
              v-bind="control"
              v-model.number="draft.cooldownSeconds"
              type="number"
              min="0"
              max="86400"
              :disabled="busy"
            />
          </UiField>
        </div>
      </div>

      <div v-else-if="activeTab === 'rules'" class="tab-pane">
        <div class="bar">
          <p class="summary">
            Детерминированные правила: срабатывают за миллисекунды без вызова LLM.
          </p>
          <UiButton
            appearance="outline"
            size="sm"
            :disabled="busy || draft.rules.length >= ROUTER_LIMITS.rules"
            @click="addRule"
          >
            <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
            Добавить правило
          </UiButton>
        </div>

        <div v-for="(rule, index) in draft.rules" :key="rule.id" class="sub-card">
          <div class="sub-head">
            <strong>Правило {{ index + 1 }}</strong>
            <UiButton
              shape="icon"
              size="sm"
              tone="danger"
              :disabled="busy"
              @click="removeRule(index)"
            >
              <ProjectorIcon name="trash-2" class="ico" aria-hidden="true" />
            </UiButton>
          </div>
          <div class="grid-2">
            <UiField v-slot="{ control }" label="Ключевые слова">
              <UiControl
                v-bind="control"
                :value="(rule.when.patterns ?? []).join(', ')"
                :disabled="busy"
                placeholder="ревью, security, diff"
                @input="updateRulePatterns(index, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
            <UiField v-slot="{ control }" label="Сложность задачи">
              <UiControl
                as="select"
                v-bind="control"
                :value="rule.when.complexity?.[0] ?? ''"
                :disabled="busy"
                @change="updateRuleComplexity(index, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Любая</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </UiControl>
            </UiField>
            <UiField v-slot="{ control }" label="Предпочесть уровень">
              <UiControl
                as="select"
                v-bind="control"
                :value="rule.prefer.tiers?.[0] ?? ''"
                :disabled="busy"
                @change="updateRulePreferTier(index, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Не важно</option>
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="deep">Deep</option>
              </UiControl>
            </UiField>
            <UiField v-slot="{ control }" label="Предпочесть агента">
              <UiControl
                as="select"
                v-bind="control"
                :value="rule.prefer.backends?.[0] ?? ''"
                :disabled="busy"
                @change="updateRulePreferBackend(index, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Любой</option>
                <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
                  {{ agent.title }}
                </option>
              </UiControl>
            </UiField>
          </div>
        </div>
        <UiHint v-if="!draft.rules.length">Правил нет — действует выбранная стратегия.</UiHint>
      </div>

      <div v-else class="tab-pane">
        <UiField v-slot="{ control }" label="Тестовая задача (dry-run)">
          <UiControl
            v-bind="control"
            v-model="previewMessage"
            placeholder="Введите текст задачи…"
          />
        </UiField>
        <div class="bar">
          <UiInline :gap="3">
            <label class="check">
              <input v-model="previewHasImages" type="checkbox" />
              Есть изображения
            </label>
            <label class="check">
              Файлов:
              <input v-model.number="previewFileCount" type="number" min="0" max="20" class="num" />
            </label>
          </UiInline>
          <UiButton appearance="solid" size="sm" :busy="previewBusy" @click="runPreview">
            Проверить
          </UiButton>
        </div>

        <UiMessage v-if="previewError" tone="danger">{{ previewError }}</UiMessage>
        <div v-if="previewResult" class="preview-card">
          <div class="preview-main">
            <strong>Выбран: {{ previewResult.chosen.backend }}</strong>
            <UiBadge v-if="previewResult.chosen.provider">{{
              previewResult.chosen.provider
            }}</UiBadge>
            <UiBadge>score {{ previewResult.chosen.score }}</UiBadge>
          </div>
          <p class="summary">{{ previewResult.chosen.reason }}</p>
          <p class="summary">
            Сигналы: сложность <code>{{ previewResult.signals.complexity }}</code>, ~{{
              previewResult.signals.estimatedTokens
            }}
            токенов
            <span v-if="previewResult.signals.matchedRules.length">
              · правила: {{ previewResult.signals.matchedRules.join(", ") }}
            </span>
          </p>
        </div>
      </div>
    </UiCard>
  </section>
</template>

<style scoped>
.routers-root {
  display: grid;
  gap: var(--sp-3);
}
.overview-head,
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.overview-head h3,
.editor-title h3 {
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
.router-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--sp-2);
}
.router-tile {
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
.router-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.tile-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
  flex-shrink: 0;
}
.tile-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.tile-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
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
  color: var(--faint);
  flex-shrink: 0;
}
.editor-card {
  display: grid;
  gap: var(--sp-3);
}
.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.editor-title {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.tabs {
  display: flex;
  gap: var(--sp-1);
  border-bottom: 1px solid var(--line);
  padding-bottom: var(--sp-1);
  flex-wrap: wrap;
}
.tab {
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  cursor: pointer;
}
.tab:hover {
  color: var(--text);
  background: var(--bg-2);
}
.tab.active {
  color: var(--text);
  background: var(--bg-3);
  border-color: var(--line);
  font-weight: 500;
}
.tab-pane {
  display: grid;
  gap: var(--sp-3);
}
.sub-card {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.sub-head strong {
  font-size: var(--fs-xs);
  color: var(--text);
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
  align-items: start;
}
.check {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-size: var(--fs-xs);
  color: var(--text);
}
.num {
  width: 58px;
}
.preview-card {
  display: grid;
  gap: var(--sp-1);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.preview-main {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  font-size: var(--fs-xs);
}
.ico {
  width: 13px;
  height: 13px;
}
.ico-lg {
  width: 16px;
  height: 16px;
}
@media (max-width: 640px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
