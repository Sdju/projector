<script setup lang="ts">
import { UiMessage } from "../ui/UiMessage/index.ts";
import { computed, inject, onBeforeUnmount, ref, useId, watch } from "vue";
import type {
  WorkflowRun,
  WorkflowRunControlAction,
  WorkflowStepExecutorOverride,
} from "@ai-projector/core/modules/workflows/index.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { UiControl } from "../ui/UiControl/index.ts";
import { controlWorkflowRun } from "../workflows/index.ts";
import { canvasRunCapabilities } from "./run-controls.ts";
import { canvasScopeKey } from "./scope.ts";

const props = defineProps<{
  run: WorkflowRun;
  projectId: string;
  archived?: boolean;
  embedded?: boolean;
}>();
const emit = defineEmits<{ refresh: []; runChange: [run: WorkflowRun] }>();

const busy = ref(false);
const error = ref("");
const picker = ref<"" | "retry" | "executor">("");
const retryStepId = ref("");
const executorStepId = ref("");
const role = ref("");
const model = ref("");
const roles = ref<{ id: string; label: string }[]>([]);
const rolesLoaded = ref(false);
const caps = computed(() => canvasRunCapabilities(props.run, props.archived));

watch(
  () => [props.run.id, caps.value.defaultRetryStepId, caps.value.defaultExecutorStepId] as const,
  ([, retryDefault, execDefault]) => {
    if (!caps.value.retrySteps.some((s) => s.id === retryStepId.value))
      retryStepId.value = retryDefault ?? "";
    if (!caps.value.executorSteps.some((s) => s.id === executorStepId.value))
      executorStepId.value = execDefault ?? "";
  },
  { immediate: true },
);

const { scope } = useCommandScope("canvas-run-controls:" + useId(), () => ({
  surface: "canvas",
  projectId: props.projectId,
  canvasId: props.run.canvas?.id ?? null,
  blockId: props.run.canvas?.blockId ?? null,
  runId: props.run.id,
}));
function execute(id: string, args?: unknown) {
  scope.activate();
  void scope.executeCommand(id, args).catch((cause) => {
    error.value = cause instanceof Error ? cause.message : String(cause);
  });
}
const unregisterScope = inject(canvasScopeKey, null)?.registerChildScope(scope, {
  blockId: () => props.run.canvas?.blockId,
  runId: () => props.run.id,
});
onBeforeUnmount(() => unregisterScope?.());

async function send(action: WorkflowRunControlAction, explicitRequestId?: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  const requestId =
    explicitRequestId ||
    (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
  try {
    const next = await controlWorkflowRun(props.run.id, {
      ...action,
      rev: props.run.rev,
      requestId,
      ...(props.run.canvas?.id && props.run.canvas?.blockId
        ? { canvas: { id: props.run.canvas.id, blockId: props.run.canvas.blockId } }
        : {}),
    });
    picker.value = "";
    emit("runChange", next);
    return next;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
    throw cause;
  } finally {
    busy.value = false;
    emit("refresh");
  }
}

const specs = [
  ["pause", "Пауза", "Поставить запуск на паузу на границе шагов.", () => caps.value.canPause],
  [
    "resume",
    "Продолжить",
    "Продолжить приостановленный или прерванный запуск без повтора завершённых шагов.",
    () => caps.value.canResume,
  ],
  ["stop", "Остановить", "Немедленно остановить запуск workflow.", () => caps.value.canStop],
] as const;

for (const [action, title, description, enabled] of specs) {
  scope.registerCommand({
    id: `ide.canvas.workflow.${action}`,
    title: `${title} запуск workflow`,
    description,
    enabled: () => !busy.value && enabled(),
    run: (args) =>
      send(
        { action },
        typeof (args as { requestId?: unknown })?.requestId === "string"
          ? (args as { requestId: string }).requestId
          : undefined,
      ),
  });
}

scope.registerCommand({
  id: "ide.canvas.workflow.retryStep",
  title: "Повторить шаг workflow",
  description: "Повторяет выбранный шаг с сохранением чекпоинтов завершённых шагов.",
  arguments: { stepId: "ID шага для повтора" },
  enabled: () => !busy.value && caps.value.canRetryStep,
  run: (args) => {
    const p = (args && typeof args === "object" ? args : {}) as {
      stepId?: string;
      fromStepId?: string;
      requestId?: string;
    };
    return send(
      {
        action: "retry",
        fromStepId: p.stepId || p.fromStepId || retryStepId.value || caps.value.defaultRetryStepId,
      },
      p.requestId,
    );
  },
});

scope.registerCommand({
  id: "ide.canvas.workflow.changeExecutor",
  title: "Сменить исполнителя шага workflow",
  description: "Задаёт новую роль/бэкенд/модель для шага агента или LLM и повторяет шаг.",
  arguments: { stepId: "ID шага", role: "ID роли", model: "Модель", retry: "Повторить сразу" },
  enabled: () => !busy.value && caps.value.canChangeExecutor,
  run: (args) => {
    const p = (args && typeof args === "object" ? args : {}) as {
      stepId?: string;
      role?: string;
      backend?: string;
      model?: string;
      executor?: WorkflowStepExecutorOverride;
      retry?: boolean;
      requestId?: string;
    };
    const stepId = p.stepId || executorStepId.value || caps.value.defaultExecutorStepId;
    if (!stepId) throw new Error("Выберите шаг для смены исполнителя.");
    const executor: WorkflowStepExecutorOverride = p.executor ?? {
      ...(p.role || role.value.trim() ? { role: p.role || role.value.trim() } : {}),
      ...(p.backend ? { backend: p.backend } : {}),
      ...(p.model || model.value.trim() ? { model: p.model || model.value.trim() } : {}),
    };
    if (!Object.keys(executor).length) throw new Error("Укажите роль или модель исполнителя.");
    return send({ action: "change-executor", stepId, executor, retry: p.retry }, p.requestId);
  },
});

async function openExecutorPicker() {
  picker.value = picker.value === "executor" ? "" : "executor";
  if (picker.value !== "executor" || rolesLoaded.value) return;
  try {
    const res = await fetch("/api/agent/roles", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as {
      roles?: { id: string; name?: string; displayName?: string; kind?: string }[];
    };
    roles.value = (data.roles ?? [])
      .filter((r) => r.kind !== "service")
      .map((r) => ({ id: r.id, label: r.displayName || r.name || r.id }));
    rolesLoaded.value = true;
  } catch {
    // User can still enter a role or model manually.
  }
}

const visible = computed(
  () =>
    caps.value.pausing ||
    caps.value.canPause ||
    caps.value.canResume ||
    caps.value.canStop ||
    caps.value.canRetryStep ||
    caps.value.canChangeExecutor,
);
</script>

<template>
  <section
    v-if="visible"
    class="controls"
    :class="{ 'is-embedded': embedded }"
    aria-label="Управление запуском"
  >
    <div class="row">
      <span v-if="caps.pausing" class="note" role="status">Приостановка после текущего шага…</span>
      <UiButton
        v-if="caps.canPause"
        type="button"
        size="sm"
        :disabled="busy"
        data-command="ide.canvas.workflow.pause"
        @click="execute('ide.canvas.workflow.pause')"
      >
        <ProjectorIcon name="pause" aria-hidden="true" />
        Пауза
      </UiButton>
      <UiButton
        v-if="caps.canResume"
        type="button"
        size="sm"
        appearance="solid"
        :disabled="busy"
        data-command="ide.canvas.workflow.resume"
        @click="execute('ide.canvas.workflow.resume')"
      >
        <ProjectorIcon name="play" aria-hidden="true" />
        {{ caps.pausing ? "Отменить паузу" : "Продолжить" }}
      </UiButton>
      <UiButton
        v-if="caps.canStop"
        type="button"
        size="sm"
        tone="danger"
        :disabled="busy"
        data-command="ide.canvas.workflow.stop"
        @click="execute('ide.canvas.workflow.stop')"
      >
        <ProjectorIcon name="square" aria-hidden="true" />
        Остановить
      </UiButton>
      <UiButton
        v-if="caps.canRetryStep"
        type="button"
        size="sm"
        :active="picker === 'retry'"
        :disabled="busy"
        :data-command="caps.retrySteps.length === 1 ? 'ide.canvas.workflow.retryStep' : undefined"
        @click="
          caps.retrySteps.length === 1
            ? execute('ide.canvas.workflow.retryStep', { stepId: caps.retrySteps[0]!.id })
            : (picker = picker === 'retry' ? '' : 'retry')
        "
      >
        <ProjectorIcon name="rotate-ccw" aria-hidden="true" />
        Повторить шаг
      </UiButton>
      <UiButton
        v-if="caps.canChangeExecutor"
        type="button"
        size="sm"
        :active="picker === 'executor'"
        :disabled="busy"
        @click="openExecutorPicker"
      >
        <ProjectorIcon name="sliders-horizontal" aria-hidden="true" />
        Сменить исполнителя
      </UiButton>
    </div>

    <div v-if="picker === 'retry' && caps.canRetryStep" class="picker-panel">
      <UiControl
        as="select"
        appearance="inset"
        v-model="retryStepId"
        :disabled="busy"
        aria-label="Шаг для повтора"
        class="picker-field"
      >
        <option v-for="s in caps.retrySteps" :key="s.id" :value="s.id">
          {{ s.label }} ({{ s.id }})
        </option>
      </UiControl>
      <UiButton
        type="button"
        size="sm"
        appearance="solid"
        :disabled="busy || !retryStepId"
        data-command="ide.canvas.workflow.retryStep"
        @click="execute('ide.canvas.workflow.retryStep', { stepId: retryStepId })"
      >
        <ProjectorIcon name="rotate-ccw" aria-hidden="true" />
        Запустить повтор
      </UiButton>
    </div>

    <div v-if="picker === 'executor' && caps.canChangeExecutor" class="picker-panel">
      <UiControl
        as="select"
        appearance="inset"
        v-model="executorStepId"
        :disabled="busy"
        aria-label="Шаг для смены исполнителя"
        class="picker-field"
      >
        <option v-for="s in caps.executorSteps" :key="s.id" :value="s.id">
          {{ s.label }} ({{ s.id }})
        </option>
      </UiControl>
      <UiControl
        v-if="roles.length"
        as="select"
        appearance="inset"
        v-model="role"
        :disabled="busy"
        aria-label="Новая роль"
        class="picker-field"
      >
        <option value="">Без смены роли</option>
        <option v-for="r in roles" :key="r.id" :value="r.id">{{ r.label }}</option>
      </UiControl>
      <UiControl
        v-else
        appearance="inset"
        v-model="role"
        placeholder="ID роли"
        aria-label="ID роли"
        :disabled="busy"
        class="picker-field"
      />
      <UiControl
        appearance="inset"
        v-model="model"
        placeholder="Модель (опц.)"
        aria-label="Новая модель"
        :disabled="busy"
        class="picker-field"
      />
      <UiButton
        type="button"
        size="sm"
        appearance="solid"
        :disabled="busy || !executorStepId || (!role.trim() && !model.trim())"
        data-command="ide.canvas.workflow.changeExecutor"
        @click="
          execute('ide.canvas.workflow.changeExecutor', {
            stepId: executorStepId,
            role: role.trim() || undefined,
            model: model.trim() || undefined,
          })
        "
      >
        <ProjectorIcon name="check" aria-hidden="true" />
        Применить
      </UiButton>
    </div>

    <UiMessage v-if="error" role="alert" tone="danger" size="xs" flush wrap>{{ error }}</UiMessage>
  </section>
</template>

<style scoped>
.controls {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
}
.controls.is-embedded {
  flex: 0 1 auto;
}
.controls.is-embedded:has(.picker-panel) {
  flex: 1 0 100%;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
}
.row :deep(svg),
.picker-panel :deep(svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.picker-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-raised-background, var(--bg-3));
}
.picker-field {
  flex: 1 1 160px;
  min-height: var(--control-h-sm);
}
.note {
  color: var(--warn);
  font-size: var(--fs-xs);
}
</style>
