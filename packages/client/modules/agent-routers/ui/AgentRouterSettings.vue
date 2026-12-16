<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import {
  ROUTER_LIMITS,
  type AgentRouter,
  type AgentRouterCandidate,
} from "@ai-projector/core/modules/agent-router/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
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
import {
  STRATEGY_HINTS as strategyHints,
  STRATEGY_LABEL,
  adoptRouterDraft,
  createRouterDraft,
  payloadOfRouterDraft,
} from "../model/router-draft.ts";
import { modelControlFor } from "../model/router-controls.ts";
import AgentRouterOverview from "./AgentRouterOverview.vue";
import AgentRouterCandidateCard from "./AgentRouterCandidateCard.vue";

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
const draft = reactive(createRouterDraft());

const previewBusy = ref(false);
const previewError = ref("");
const chosenId = ref("");
const reasons = ref(new Map<string, string>());
const updating = computed(() => previewBusy.value || loadingControls.value);

const selectedRouter = computed(() => routers.value.find((item) => item.id === selectedId.value));
const editing = computed(() => creating.value || Boolean(selectedRouter.value));

async function ensureControls(backend: string) {
  if (!backend || controlsCache[backend]) return;
  try {
    controlsCache[backend] = await controlsFor(backend);
  } catch {
    controlsCache[backend] = [];
  }
}

function modelControlOf(backend: string): RouterControl | undefined {
  return modelControlFor(backend, controlsCache[backend]);
}

function loadDraftFrom(router: AgentRouter) {
  adoptRouterDraft(draft, router);
  reasons.value.clear();
  previewError.value = "";
  for (const candidate of draft.candidates) void ensureControls(candidate.backend);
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
  Object.assign(draft, createRouterDraft(), {
    name: "Новый роутер",
    candidates: [
      {
        id: "cand-1",
        backend: defaultBackend,
        ...(Object.keys(initialSelection).length ? { selection: initialSelection } : {}),
      },
    ],
  });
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

async function submit() {
  const payload = payloadOfRouterDraft(draft);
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
  const payload = payloadOfRouterDraft(draft);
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

    <AgentRouterOverview
      v-else-if="!editing"
      :routers="routers"
      :agents="agents"
      :busy="busy"
      @create="startCreate"
      @open="openRouter"
    />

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

        <AgentRouterCandidateCard
          v-for="(candidate, index) in draft.candidates"
          :key="candidate.id"
          :candidate="candidate"
          :index="index"
          :total="draft.candidates.length"
          :agents="agents"
          :controls="controlsCache[candidate.backend]"
          :chosen="chosenId === candidate.id"
          :reason="reasons.get(reasonKey(candidate)) ?? ''"
          :busy="busy"
          @move="(offset) => moveCandidate(index, offset)"
          @remove="removeCandidate(index)"
          @change-backend="(backend) => changeCandidateBackend(index, backend)"
          @change-model="(value) => changeCandidateModel(index, value)"
          @change-extra="(key, value) => setExtra(candidate, key, value)"
        />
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
.routers-root,
.editor-card,
.tab-pane {
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.routers-root {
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
@container (max-width: 480px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 640px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
