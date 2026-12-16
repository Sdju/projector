<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import {
  copyAgentRouter,
  ROUTER_LIMITS,
  type AgentRouter,
  type AgentRouterCandidate,
  type AgentRouterStrategy,
} from "@ai-projector/core/modules/agent-router/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import {
  primaryControlIdOf,
  usesRoutingTelemetry,
} from "../../agents-integration/catalog/index.ts";
import { useAgentRouters, type RouterControl } from "../model/routers.ts";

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
  preview,
  controlsFor,
} = useAgentRouters();

const selectedId = ref("");
const creating = ref(false);
const controlsCache = reactive<Record<string, RouterControl[]>>({});

const draft = reactive<{
  name: string;
  description: string;
  strategy: AgentRouterStrategy;
  unknownQuota: "allow" | "skip";
  cooldownSeconds: number;
  candidates: AgentRouterCandidate[];
}>({
  name: "",
  description: "",
  strategy: "cascade",
  unknownQuota: "allow",
  cooldownSeconds: 120,
  candidates: [],
});

const previewBusy = ref(false);
const previewError = ref("");
const chosenId = ref("");
const reasons = ref(new Map<string, string>());
const updating = computed(() => previewBusy.value || loadingControls.value);

const selectedRouter = computed(() => routers.value.find((item) => item.id === selectedId.value));
const editing = computed(() => creating.value || Boolean(selectedRouter.value));

const strategyHints: Record<AgentRouterStrategy, string> = {
  cascade:
    "Идём по списку, но пропускаем тех, кто тратит быстрее плана больше чем на 8 п. п. Если так у всех, берём первого.",
  pace: "Список не важен: берём того, у кого больше всего неистраченного относительно плана. Список решает только ничью.",
  ordered: "Всегда первый по списку, пока его квота не исчерпана. Расход не учитывается.",
  utility:
    "Тратим каждую подписку ровно по её недельному или месячному периоду. Обходим исполнителей, у которых в любом окне (5 ч, неделя, месяц) осталось меньше 10%. Не переключаемся с прошлого выбора ради небольшого выигрыша. Первый по списку немного в приоритете.",
};

const STRATEGY_LABEL: Record<AgentRouterStrategy, string> = {
  ordered: "Строго по порядку",
  cascade: "По порядку, без перерасхода",
  pace: "Наибольший запас к плану",
  utility: "Ровный график, без лишних переключений",
};

async function ensureControls(backend: string) {
  if (!backend || controlsCache[backend]) return;
  try {
    controlsCache[backend] = await controlsFor(backend);
  } catch {
    controlsCache[backend] = [];
  }
}

function modelControlOf(backend: string): RouterControl | undefined {
  const list = controlsCache[backend] ?? [];
  const preferred = primaryControlIdOf(backend);
  return (
    list.find((item) => item.id === preferred) ??
    list.find((item) => item.id === "provider") ??
    list.find((item) => item.id === "model" || item.category === "model")
  );
}

function extraControls(backend: string) {
  return (controlsCache[backend] ?? []).filter(
    (c) => c !== modelControlOf(backend) && c.options?.length,
  );
}
function loadDraftFrom(router: AgentRouter) {
  const copy = copyAgentRouter(router);
  draft.name = copy.name;
  draft.description = copy.description ?? "";
  draft.strategy = copy.strategy;
  draft.unknownQuota = copy.unknownQuota ?? "allow";
  draft.cooldownSeconds = copy.cooldownSeconds ?? 120;
  draft.candidates = copy.candidates;
  reasons.value.clear();
  previewError.value = "";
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
  selectedId.value = "";
  const defaultBackend =
    agents.value.find((agent) => agent.builtin)?.backend ?? agents.value[0]?.backend ?? "";
  await ensureControls(defaultBackend);
  const control = modelControlOf(defaultBackend);
  const initialSelection: Record<string, string> = {};
  if (control?.current) initialSelection[control.id] = control.current;
  creating.value = true;
  draft.name = "Новый роутер";
  draft.description = "";
  draft.strategy = "cascade";
  draft.unknownQuota = "allow";
  draft.cooldownSeconds = 120;
  draft.candidates = [
    {
      id: "cand-1",
      backend: defaultBackend,
      ...(Object.keys(initialSelection).length ? { selection: initialSelection } : {}),
    },
  ];
  reasons.value.clear();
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
  const defaultBackend =
    agents.value.find((agent) => agent.builtin)?.backend ?? agents.value[0]?.backend ?? "";
  await ensureControls(defaultBackend);
  const control = modelControlOf(defaultBackend);
  const controlId = control?.id ?? primaryControlIdOf(defaultBackend);
  const used = new Set(draft.candidates.map((item) => item.selection?.[controlId] ?? ""));
  const nextOption =
    control?.options.find((opt) => !used.has(opt.value))?.value ?? control?.current;
  draft.candidates.push({
    id: nextCandidateId(),
    backend: defaultBackend,
    ...(control && nextOption ? { selection: { [control.id]: nextOption } } : {}),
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
  const candidate = draft.candidates[index];
  if (!candidate) return;
  candidate.backend = backend;
  candidate.selection = undefined;
  await ensureControls(backend);
  if (candidate.backend !== backend || candidate.selection) return;
  const control = modelControlOf(backend);
  candidate.selection = control?.current ? { [control.id]: control.current } : undefined;
}

function setExtra(candidate: AgentRouterCandidate, key: string, value: string) {
  if (value) (candidate.selection ??= {})[key] = value;
  else if (candidate.selection) delete candidate.selection[key];
}
function changeCandidateModel(index: number, value: string) {
  const candidate = draft.candidates[index];
  if (!candidate) return;
  const control = modelControlOf(candidate.backend);
  const key = control?.id ?? primaryControlIdOf(candidate.backend);
  setExtra(candidate, key, value);
}

function candidateModelValue(candidate: AgentRouterCandidate): string {
  const control = modelControlOf(candidate.backend);
  if (control) return candidate.selection?.[control.id] ?? "";
  return (
    candidate.selection?.[primaryControlIdOf(candidate.backend)] ??
    candidate.selection?.provider ??
    candidate.selection?.model ??
    ""
  );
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
    })),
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

const loadingControls = computed(() => draft.candidates.some((c) => !controlsCache[c.backend]));
// Keep quota text for unchanged rows while the new order is being calculated.
function reasonKey(candidate: AgentRouterCandidate) {
  return JSON.stringify([candidate.id, candidate.backend, candidate.selection]);
}
const invalid = computed(() =>
  draft.candidates.some(
    (c) => usesRoutingTelemetry(c.backend) && !c.selection?.provider?.includes(":"),
  ),
);
let revision = 0;
watch(
  // A rename does not change the route. Wait for backend defaults before previewing.
  () =>
    editing.value && !loadingControls.value && !invalid.value
      ? [selectedId.value, draft.strategy, draft.unknownQuota, draft.candidates]
      : null,
  (payload, _, cleanup) => {
    revision++;
    previewError.value = "";
    previewBusy.value = Boolean(payload);
    chosenId.value = "";
    if (!payload) return;
    const timer = setTimeout(() => void runPreview(), 400);
    const refresh = setInterval(() => {
      if (!document.hidden && !previewBusy.value) void runPreview();
    }, 60000);
    cleanup(() => {
      clearTimeout(timer);
      clearInterval(refresh);
    });
  },
  { deep: true },
);
async function runPreview() {
  const current = ++revision;
  previewBusy.value = true;
  previewError.value = "";
  const payload = buildPayload();
  try {
    const res = await preview({
      router: {
        ...payload,
        name: draft.name.trim() || "Предпросмотр",
        id: selectedId.value || "router-preview",
      },
      message: "",
    });
    if (current === revision) {
      chosenId.value = res.decision.chosen.candidateId;
      const byId = new Map(res.decision.evaluations.map((e) => [e.candidateId, e.reason]));
      reasons.value = new Map(
        (payload.candidates ?? []).map((c) => [reasonKey(c), byId.get(c.id) ?? ""]),
      );
    }
  } catch (err) {
    if (current !== revision) return;
    chosenId.value = "";
    reasons.value.clear();
    previewError.value = err instanceof Error ? err.message : "Не удалось проверить роутер";
  } finally {
    if (current === revision) previewBusy.value = false;
  }
}

onMounted(() => void load().catch(() => undefined));
</script>

<template>
  <section class="routers-root" data-testid="agent-routers-settings">
    <UiMessage v-if="!editing && error" tone="danger">{{ error }}</UiMessage>
    <UiMessage v-else-if="!editing && notice">{{ notice }}</UiMessage>
    <UiLoader v-if="!loaded" size="sm">Читаю роутеры…</UiLoader>

    <template v-else-if="!editing">
      <div class="overview-head">
        <div>
          <h3>Каскады моделей</h3>
          <p class="summary">
            Соберите каскад моделей и назначьте его роли. При запуске Projector проверит доступность
            и расход квот.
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
            <ProjectorIcon name="git-branch" class="ico-lg" aria-hidden="true" />
          </span>
          <span class="tile-copy">
            <span class="tile-head">
              <span class="tile-title">{{ item.name }}</span>
            </span>
            <span class="tile-sub">
              {{ STRATEGY_LABEL[item.strategy] }} ·
              {{
                item.candidates
                  .map((c) => agents.find((a) => a.backend === c.backend)?.title ?? c.backend)
                  .join(" → ")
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
          <h3>{{ creating ? "Новый роутер" : selectedRouter?.name || selectedId }}</h3>
        </div>
        <UiInline :gap="2">
          <UiButton
            v-if="!creating && selectedId"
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
            :disabled="busy || loadingControls || invalid || !draft.name.trim()"
            @click="submit"
            >Сохранить</UiButton
          >
        </UiInline>
      </div>

      <div class="tab-pane">
        <div class="grid-2">
          <UiField v-slot="{ control }" label="Название"
            ><UiControl
              v-bind="control"
              v-model="draft.name"
              :disabled="busy"
              placeholder="Smart Model"
          /></UiField>
          <UiField v-slot="{ control }" label="Способ выбора"
            ><UiControl as="select" v-bind="control" v-model="draft.strategy" :disabled="busy">
              <option v-for="(label, key) in STRATEGY_LABEL" :key="key" :value="key">
                {{ label }}
              </option>
            </UiControl></UiField
          >
        </div>
        <div class="strategy-hints">
          <UiHint
            v-for="(hint, key) in strategyHints"
            :key="key"
            :class="{ reserved: key !== draft.strategy }"
            >{{ hint }}</UiHint
          >
        </div>
        <UiField v-slot="{ control }" label="Если график неизвестен"
          ><UiControl as="select" v-bind="control" v-if="draft.strategy === 'ordered'" disabled
            ><option>Сохранить порядок</option></UiControl
          >
          <UiControl
            v-else
            as="select"
            v-bind="control"
            v-model="draft.unknownQuota"
            :disabled="busy"
            ><option value="allow">В последнюю очередь</option>
            <option value="skip">Пропустить</option></UiControl
          ></UiField
        >
      </div>
      <div class="tab-pane">
        <div class="bar">
          <p class="summary">
            Исполнители
            <UiSpinner
              :class="{ reserved: !updating }"
              class="preview-spinner"
              label="Проверяю доступность"
            />
          </p>
          <UiButton
            appearance="outline"
            size="sm"
            :disabled="busy || draft.candidates.length >= ROUTER_LIMITS.candidates"
            @click="addCandidate"
          >
            <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
            Добавить исполнителя
          </UiButton>
        </div>

        <div
          v-for="(candidate, index) in draft.candidates"
          :key="candidate.id"
          class="sub-card"
          :data-candidate-id="candidate.id"
        >
          <div class="sub-head">
            <strong
              >{{ index + 1 }}.
              {{
                agents.find((a) => a.backend === candidate.backend)?.title ?? candidate.backend
              }}</strong
            >
            <UiBadge :class="{ reserved: chosenId !== candidate.id }">Выбран сейчас</UiBadge>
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
                :disabled="busy || draft.candidates.length <= 1"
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
                v-if="
                  !controlsCache[candidate.backend] ||
                  modelControlOf(candidate.backend)?.options.length
                "
                as="select"
                v-bind="control"
                :value="candidateModelValue(candidate)"
                :disabled="busy || !controlsCache[candidate.backend]"
                @change="changeCandidateModel(index, ($event.target as HTMLSelectElement).value)"
              >
                <option
                  v-if="!controlsCache[candidate.backend]"
                  :value="candidateModelValue(candidate)"
                >
                  {{ candidateModelValue(candidate) || "Загрузка…" }}
                </option>
                <option v-else value="">По умолчанию агента</option>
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
                :placeholder="
                  usesRoutingTelemetry(candidate.backend)
                    ? 'provider:model'
                    : 'ID модели или по умолчанию'
                "
                @input="changeCandidateModel(index, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
          </div>
          <details
            :key="candidate.backend"
            class="extra"
            :class="{ reserved: !extraControls(candidate.backend).length }"
          >
            <summary>Параметры агента</summary>
            <div class="grid-2">
              <UiField
                v-for="extra in extraControls(candidate.backend)"
                :key="extra.id"
                v-slot="{ control }"
                :label="extra.name || extra.id"
              >
                <UiControl
                  as="select"
                  v-bind="control"
                  :disabled="busy"
                  :value="candidate.selection?.[extra.id] ?? ''"
                  @change="
                    setExtra(candidate, extra.id, ($event.target as HTMLSelectElement).value)
                  "
                >
                  <option value="">По умолчанию агента</option>
                  <option v-for="opt in extra.options" :key="opt.value" :value="opt.value">
                    {{ opt.name }}
                  </option>
                </UiControl></UiField
              >
            </div>
          </details>
          <UiHint class="reason" :title="reasons.get(reasonKey(candidate))">{{
            reasons.get(reasonKey(candidate))
          }}</UiHint>
        </div>
      </div>
      <UiMessage v-if="error" tone="danger">{{ error }}</UiMessage>
      <UiMessage v-else-if="previewError" tone="danger">{{ previewError }}</UiMessage>
      <UiHint v-else-if="invalid && !loadingControls"
        >Укажите провайдера и модель для выбранного исполнителя.</UiHint
      >
      <UiMessage v-else-if="notice">{{ notice }}</UiMessage>
    </UiCard>
  </section>
</template>

<style scoped>
.strategy-hints {
  display: grid;
}
.strategy-hints > * {
  grid-area: 1/1;
}
.reserved {
  visibility: hidden;
}
.preview-spinner {
  width: 1em;
  height: 1em;
  vertical-align: middle;
}
.reason {
  min-width: 0;
  min-height: 1lh;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.routers-root,
.editor-card,
.tab-pane,
.sub-card {
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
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
  container-type: inline-size;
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
.extra summary {
  cursor: pointer;
  font-size: var(--fs-xs);
  color: var(--text-muted);
}
.extra[open] summary {
  margin-bottom: var(--sp-2);
}
.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.sub-head strong {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--fs-xs);
  color: var(--text);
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
.ico-lg {
  width: 16px;
  height: 16px;
}
@container (max-width: 480px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
@container (max-width: 340px) {
  .sub-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .sub-head > :last-child {
    grid-column: 2;
    grid-row: 1/3;
  }
  .sub-head > :nth-child(2) {
    justify-self: start;
  }
}
@media (max-width: 640px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
