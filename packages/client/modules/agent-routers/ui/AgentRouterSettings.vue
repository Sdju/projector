<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import {
  copyAgentRouter,
  ROUTER_LIMITS,
  type AgentRouteDecision,
  type AgentRouter,
  type AgentRouterCandidate,
  type AgentRouterRule,
  type AgentRouterStrategy,
  type AgentRouterTier,
  type AgentTaskComplexity,
} from "@ai-projector/core/modules/agent-router/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import { useAgentRouters, type RouterControl } from "../model/routers.ts";

const {
  routers,
  file,
  loaded,
  busy,
  notice,
  error,
  agents,
  load,
  create,
  save,
  remove,
  preview,
  controlsFor,
} = useAgentRouters();

const selectedId = ref<string>("");
const creating = ref(false);
const controlsCache = reactive<Record<string, RouterControl[]>>({});

const draft = reactive<{
  name: string;
  description: string;
  strategy: AgentRouterStrategy;
  unknownQuota: "allow" | "skip";
  cooldownSeconds: number;
  candidates: AgentRouterCandidate[];
  rules: AgentRouterRule[];
}>({
  name: "",
  description: "",
  strategy: "smart",
  unknownQuota: "allow",
  cooldownSeconds: 120,
  candidates: [],
  rules: [],
});

const previewMessage = ref("Проведи ревью изменений и найди потенциальные баги");
const previewHasImages = ref(false);
const previewFileCount = ref(0);
const previewBusy = ref(false);
const previewError = ref("");
const previewResult = ref<AgentRouteDecision | null>(null);

const selectedRouter = computed(() => routers.value.find((item) => item.id === selectedId.value));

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
  draft.candidates = copy.candidates;
  draft.rules = copy.rules ?? [];
  previewResult.value = null;
  previewError.value = "";
  for (const candidate of copy.candidates) {
    void ensureControls(candidate.backend);
  }
}

watch(
  selectedRouter,
  (router) => {
    if (router && !creating.value) loadDraftFrom(router);
  },
  { immediate: true },
);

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
  draft.candidates = [
    {
      id: "cand-1",
      backend: defaultBackend,
      ...(Object.keys(initialSelection).length ? { selection: initialSelection } : {}),
      tier: "balanced",
    },
  ];
  draft.rules = [];
  previewResult.value = null;
  previewError.value = "";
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
  const usedProviders = new Set(draft.candidates.map((item) => item.selection?.provider ?? ""));
  const nextOption =
    control?.options.find((opt) => !usedProviders.has(opt.value))?.value ?? control?.current;
  draft.candidates.push({
    id: nextCandidateId(),
    backend: defaultBackend,
    ...(control && nextOption ? { selection: { [control.id]: nextOption } } : {}),
    tier: "balanced",
  });
}

function removeCandidate(index: number) {
  if (draft.candidates.length <= 1) return;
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
  const id = `rule-${draft.rules.length + 1}`;
  draft.rules.push({
    id,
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
  rule.when = {
    ...rule.when,
    complexity: value ? [value as AgentTaskComplexity] : undefined,
  };
}

function updateRulePreferTier(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  rule.prefer = {
    ...rule.prefer,
    tiers: value ? [value as AgentRouterTier] : undefined,
  };
}

function updateRulePreferBackend(index: number, value: string) {
  const rule = draft.rules[index];
  if (!rule) return;
  rule.prefer = {
    ...rule.prefer,
    backends: value ? [value] : undefined,
  };
}

function buildPayload(): Partial<AgentRouter> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || undefined,
    strategy: draft.strategy,
    unknownQuota: draft.unknownQuota,
    cooldownSeconds: Number.isFinite(draft.cooldownSeconds) ? draft.cooldownSeconds : 120,
    candidates: draft.candidates.map((item) => ({
      ...item,
      selection: item.selection ? { ...item.selection } : undefined,
      tags: item.tags ? [...item.tags] : undefined,
    })),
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
  selectedId.value = routers.value[0]?.id ?? "";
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

onMounted(async () => {
  await load().catch(() => undefined);
  if (routers.value.length && !selectedId.value) {
    selectedId.value = routers.value[0]!.id;
  }
});
</script>

<template>
  <section class="routers-page" data-testid="agent-routers-settings">
    <header class="head">
      <div>
        <h2>Роутеры</h2>
        <p class="note">
          Переиспользуемые профили автовыбора агента и модели для задачи. Привязываются к ролям
          (например, «Ревьюер»), обычным чатам и workflows.
        </p>
      </div>
      <UiButton appearance="primary" size="sm" :disabled="busy" @click="startCreate">
        Новый роутер
      </UiButton>
    </header>

    <p v-if="error" class="err">{{ error }}</p>
    <p v-else-if="notice" class="ok">{{ notice }}</p>
    <UiLoader v-if="!loaded" size="sm">Читаю роутеры…</UiLoader>

    <div v-else class="layout">
      <aside class="list">
        <button
          v-for="item in routers"
          :key="item.id"
          type="button"
          class="tile"
          :class="{ active: !creating && selectedId === item.id }"
          @click="openRouter(item.id)"
        >
          <span class="tile-title">{{ item.name }}</span>
          <span class="tile-sub">{{ item.strategy }} · {{ item.candidates.length }} канд.</span>
        </button>
        <p v-if="!routers.length && !creating" class="note">
          Роутеров пока нет. Создайте первый профиль автовыбора.
        </p>
        <p v-if="file" class="file-hint">{{ file }}</p>
      </aside>

      <div v-if="creating || selectedRouter" class="editor">
        <div class="editor-head">
          <h3>{{ creating ? "Новый роутер" : draft.name || selectedId }}</h3>
          <UiInline :gap="2">
            <UiButton
              v-if="!creating && selectedId"
              appearance="quiet"
              size="sm"
              :disabled="busy"
              @click="deleteSelected"
              >Удалить</UiButton
            >
            <UiButton
              appearance="primary"
              size="sm"
              :disabled="busy || !draft.name.trim()"
              @click="submit"
            >
              Сохранить
            </UiButton>
          </UiInline>
        </div>

        <div class="two-col">
          <UiField v-slot="{ control }" label="Название">
            <UiControl
              v-bind="control"
              v-model="draft.name"
              :disabled="busy"
              placeholder="Например, Smart Review"
            />
          </UiField>
          <UiField v-slot="{ control }" label="Стратегия выбора">
            <UiControl as="select" v-bind="control" v-model="draft.strategy" :disabled="busy">
              <option value="smart">Smart — эвристики сложности + правила + квоты</option>
              <option value="priority">Priority — строгий порядок + правила</option>
              <option value="cheapest">Cheapest — минимальная цена подходящей модели</option>
              <option value="quota">Quota — наибольший остаток квоты / баланса</option>
            </UiControl>
          </UiField>
        </div>

        <UiField v-slot="{ control }" label="Описание">
          <UiControl
            v-bind="control"
            v-model="draft.description"
            :disabled="busy"
            placeholder="Когда использовать этот роутер"
          />
        </UiField>

        <div class="two-col">
          <UiField v-slot="{ control }" label="Если квота неизвестна">
            <UiControl as="select" v-bind="control" v-model="draft.unknownQuota" :disabled="busy">
              <option value="allow">Оставить кандидата (подтвердить вызовом)</option>
              <option value="skip">Пропустить кандидата</option>
            </UiControl>
          </UiField>
          <UiField v-slot="{ control }" label="Cooldown после лимита (сек)">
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

        <div class="section">
          <div class="section-head">
            <h4>Кандидаты исполнения</h4>
            <UiButton
              appearance="outline"
              size="sm"
              :disabled="busy || draft.candidates.length >= ROUTER_LIMITS.candidates"
              @click="addCandidate"
              >Добавить кандидата</UiButton
            >
          </div>
          <div
            v-for="(candidate, index) in draft.candidates"
            :key="candidate.id"
            class="card"
            :data-candidate-id="candidate.id"
          >
            <div class="card-head">
              <strong>{{ index + 1 }}. {{ candidate.id }}</strong>
              <UiInline :gap="1">
                <UiButton
                  appearance="quiet"
                  size="sm"
                  :disabled="busy || index === 0"
                  @click="moveCandidate(index, -1)"
                  >Выше</UiButton
                >
                <UiButton
                  appearance="quiet"
                  size="sm"
                  :disabled="busy || index === draft.candidates.length - 1"
                  @click="moveCandidate(index, 1)"
                  >Ниже</UiButton
                >
                <UiButton
                  appearance="quiet"
                  size="sm"
                  :disabled="busy || draft.candidates.length <= 1"
                  @click="removeCandidate(index)"
                  >Удалить</UiButton
                >
              </UiInline>
            </div>
            <div class="three-col">
              <UiField v-slot="{ control }" label="Агент">
                <UiControl
                  as="select"
                  v-bind="control"
                  :value="candidate.backend"
                  :disabled="busy"
                  @change="
                    changeCandidateBackend(index, ($event.target as HTMLSelectElement).value)
                  "
                >
                  <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
                    {{ agent.title }} ({{ agent.backend }})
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
                  placeholder="provider:model или model"
                  @input="changeCandidateModel(index, ($event.target as HTMLInputElement).value)"
                />
              </UiField>
              <UiField v-slot="{ control }" label="Уровень (tier)">
                <UiControl as="select" v-bind="control" v-model="candidate.tier" :disabled="busy">
                  <option value="fast">fast — быстрая</option>
                  <option value="balanced">balanced — сбалансированная</option>
                  <option value="deep">deep — глубокая / reasoning</option>
                </UiControl>
              </UiField>
            </div>
            <div class="three-col">
              <UiField v-slot="{ control }" label="Теги (через запятую)">
                <UiControl
                  v-bind="control"
                  :value="(candidate.tags ?? []).join(', ')"
                  :disabled="busy"
                  placeholder="review, code, vision"
                  @input="changeCandidateTags(index, ($event.target as HTMLInputElement).value)"
                />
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

        <div class="section">
          <div class="section-head">
            <h4>Правила эвристик</h4>
            <UiButton
              appearance="outline"
              size="sm"
              :disabled="busy || draft.rules.length >= ROUTER_LIMITS.rules"
              @click="addRule"
              >Добавить правило</UiButton
            >
          </div>
          <div v-for="(rule, index) in draft.rules" :key="rule.id" class="card">
            <div class="card-head">
              <strong>Правило {{ index + 1 }}</strong>
              <UiButton appearance="quiet" size="sm" :disabled="busy" @click="removeRule(index)"
                >Удалить</UiButton
              >
            </div>
            <div class="two-col">
              <UiField v-slot="{ control }" label="Ключевые слова (через запятую)">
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
                  <option value="low">low — простая</option>
                  <option value="medium">medium — средняя</option>
                  <option value="high">high — сложная</option>
                </UiControl>
              </UiField>
            </div>
            <div class="two-col">
              <UiField v-slot="{ control }" label="Предпочесть уровень (tier)">
                <UiControl
                  as="select"
                  v-bind="control"
                  :value="rule.prefer.tiers?.[0] ?? ''"
                  :disabled="busy"
                  @change="updateRulePreferTier(index, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">Не важно</option>
                  <option value="fast">fast</option>
                  <option value="balanced">balanced</option>
                  <option value="deep">deep</option>
                </UiControl>
              </UiField>
              <UiField v-slot="{ control }" label="Предпочесть агента">
                <UiControl
                  as="select"
                  v-bind="control"
                  :value="rule.prefer.backends?.[0] ?? ''"
                  :disabled="busy"
                  @change="
                    updateRulePreferBackend(index, ($event.target as HTMLSelectElement).value)
                  "
                >
                  <option value="">Любой</option>
                  <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
                    {{ agent.title }} ({{ agent.backend }})
                  </option>
                </UiControl>
              </UiField>
            </div>
          </div>
          <UiHint>
            Правила срабатывают детерминированно за миллисекунды без вызова LLM. Можно сочетать с
            автооценкой сложности, паспортами моделей и квотами.
          </UiHint>
        </div>

        <div class="section preview-box">
          <div class="section-head">
            <h4>Проверить на задаче (dry-run)</h4>
            <UiButton appearance="outline" size="sm" :disabled="previewBusy" @click="runPreview">
              Проверить
            </UiButton>
          </div>
          <UiField v-slot="{ control }" label="Тестовый запрос">
            <UiControl
              v-bind="control"
              v-model="previewMessage"
              placeholder="Введите текст задачи..."
            />
          </UiField>
          <UiInline :gap="3">
            <label class="check">
              <input v-model="previewHasImages" type="checkbox" />
              Есть изображения (vision)
            </label>
            <label class="check">
              Файлов:
              <input
                v-model.number="previewFileCount"
                type="number"
                min="0"
                max="20"
                class="small-num"
              />
            </label>
          </UiInline>
          <p v-if="previewError" class="err">{{ previewError }}</p>
          <div v-if="previewResult" class="preview-result">
            <p>
              <strong>Выбран:</strong>
              {{ previewResult.chosen.backend }}
              <span v-if="previewResult.chosen.provider"
                >· {{ previewResult.chosen.provider }}</span
              >
              ({{ previewResult.chosen.candidateId }}, score {{ previewResult.chosen.score }}) —
              {{ previewResult.chosen.reason }}
            </p>
            <p class="note">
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
      </div>
    </div>
  </section>
</template>

<style scoped>
.routers-page {
  display: grid;
  gap: var(--sp-4);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
}
.head h2 {
  margin: 0 0 var(--sp-1);
}
.note {
  margin: 0;
  color: var(--text-2);
  font-size: var(--fs-sm);
}
.err {
  margin: 0;
  color: var(--danger);
  font-size: var(--fs-sm);
}
.ok {
  margin: 0;
  color: var(--accent);
  font-size: var(--fs-sm);
}
.layout {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: var(--sp-4);
  align-items: start;
}
.list {
  display: grid;
  gap: var(--sp-2);
}
.tile {
  display: grid;
  gap: 2px;
  text-align: left;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  cursor: pointer;
}
.tile.active {
  border-color: var(--accent);
}
.tile-title {
  font-weight: 500;
}
.tile-sub {
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.file-hint {
  margin: var(--sp-2) 0 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
  word-break: break-all;
}
.editor {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--bg-1);
}
.editor-head,
.section-head,
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.editor-head h3,
.section-head h4 {
  margin: 0;
}
.section {
  display: grid;
  gap: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
.card {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}
.three-col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-3);
}
.check {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-size: var(--fs-sm);
}
.small-num {
  width: 64px;
}
.preview-result {
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--r-md);
  background: var(--bg-2);
  font-size: var(--fs-sm);
}
@media (max-width: 820px) {
  .layout,
  .two-col,
  .three-col {
    grid-template-columns: 1fr;
  }
}
</style>
