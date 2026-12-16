<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from "vue";
import type {
  AgentBot,
  BotRoutine,
  BotRoutineActivity,
  RoutineSchedule,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  createBotRoutine,
  deleteBotRoutine,
  pauseBotRoutine,
  readBotActivity,
  readBotRoutines,
  resumeBotRoutine,
  runBotRoutine,
  updateBotRoutine,
  type RoutineWriteInput,
} from "../api/routines.ts";
import {
  fillRoutineForm,
  resetRoutineForm,
  scheduleFromForm,
  type RoutineForm,
} from "../model/routines.ts";
import AgentBotRoutineForm from "./AgentBotRoutineForm.vue";
import AgentBotRoutineItem from "./AgentBotRoutineItem.vue";
import AgentBotRoutineActivity from "./AgentBotRoutineActivity.vue";

const props = defineProps<{ bot: AgentBot }>();

const busy = ref("");
const commands = useCommandScope(`agent-bot-routines:${useId()}`, () => ({
  surface: "agentBotRoutines",
  bot: props.bot.id,
  busy: busy.value,
}));
const activate = () => commands.scope.activate();
const routines = ref<BotRoutine[]>([]);
const activity = ref<BotRoutineActivity[]>([]);
const loading = ref(false);
const error = ref("");
const openForm = ref(false);
const editing = ref<string | undefined>();
const form = reactive<RoutineForm>({
  name: "",
  prompt: "",
  type: "interval",
  minutes: 60,
  timeOfDay: "09:00",
  weekdays: [1, 2, 3, 4, 5, 6, 0],
  onceAt: "",
});
resetRoutineForm(form);
let poll: ReturnType<typeof setTimeout> | undefined;

function resetForm() {
  editing.value = undefined;
  resetRoutineForm(form);
}

function startEdit(routine: BotRoutine) {
  editing.value = routine.id;
  fillRoutineForm(form, routine);
  openForm.value = true;
}

const schedulePayload = computed(() => scheduleFromForm(form));
const canSave = computed(
  () => !!form.name.trim() && !!form.prompt.trim() && !!schedulePayload.value && !busy.value,
);

async function reload(): Promise<void> {
  loading.value = true;
  try {
    const [nextRoutines, nextActivity] = await Promise.all([
      readBotRoutines(props.bot.id),
      readBotActivity(props.bot.id),
    ]);
    routines.value = nextRoutines;
    activity.value = nextActivity;
    error.value = "";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось загрузить расписания";
    throw cause;
  } finally {
    loading.value = false;
  }
}

function schedulePoll() {
  clearTimeout(poll);
  poll = setTimeout(() => void reload().catch(() => {}), 250);
}

async function perform<T>(key: string, action: () => Promise<T>): Promise<T> {
  busy.value = key;
  error.value = "";
  try {
    return await action();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось выполнить действие";
    throw cause;
  } finally {
    busy.value = "";
  }
}

function inputFromForm(args: Record<string, unknown> = {}): RoutineWriteInput {
  return {
    name: typeof args.name === "string" ? args.name : form.name,
    prompt: typeof args.prompt === "string" ? args.prompt : form.prompt,
    schedule: (args.schedule as RoutineSchedule | undefined) ?? scheduleFromForm(form),
  };
}

function updateInputFrom(args: Record<string, unknown> = {}): RoutineWriteInput {
  const hasExplicit =
    typeof args.name === "string" ||
    typeof args.prompt === "string" ||
    args.schedule !== undefined ||
    typeof args.enabled === "boolean";
  if (!hasExplicit) return inputFromForm();
  return {
    ...(typeof args.name === "string" ? { name: args.name } : {}),
    ...(typeof args.prompt === "string" ? { prompt: args.prompt } : {}),
    ...(args.schedule !== undefined ? { schedule: args.schedule as RoutineSchedule } : {}),
    ...(typeof args.enabled === "boolean" ? { enabled: args.enabled } : {}),
  };
}

async function create(args: Record<string, unknown> = {}) {
  return perform("create", async () => {
    const data = await createBotRoutine(props.bot.id, inputFromForm(args));
    routines.value = data.routines;
    resetForm();
    openForm.value = false;
    await reload().catch(() => {});
    return data.routine;
  });
}

async function update(routine: BotRoutine, args: Record<string, unknown> = {}) {
  return perform(routine.id, async () => {
    const data = await updateBotRoutine(props.bot.id, routine.id, updateInputFrom(args));
    routines.value = data.routines;
    resetForm();
    openForm.value = false;
    await reload().catch(() => {});
    return data.routine;
  });
}

async function toggle(routine: BotRoutine) {
  return perform(routine.id, async () => {
    const data = routine.enabled
      ? await pauseBotRoutine(props.bot.id, routine.id)
      : await resumeBotRoutine(props.bot.id, routine.id);
    routines.value = data.routines;
    await reload().catch(() => {});
    return data.routine;
  });
}

async function runNow(routine: BotRoutine, requestId?: string) {
  return perform(routine.id, async () => {
    const data = await runBotRoutine(props.bot.id, routine.id, requestId);
    routines.value = data.routines;
    await reload().catch(() => {});
    return data.run;
  });
}

async function remove(routine: BotRoutine) {
  if (!window.confirm(`Удалить расписание «${routine.name}»?`)) return;
  await perform(routine.id, async () => {
    routines.value = (await deleteBotRoutine(props.bot.id, routine.id)).routines;
    if (editing.value === routine.id) {
      resetForm();
      openForm.value = false;
    }
    await reload().catch(() => {});
  }).catch(() => undefined);
}

function find(value: unknown): BotRoutine {
  const id = commandArgs(value).routine;
  const routine = routines.value.find((item) => item.id === id);
  if (!routine) throw new Error("Расписание не найдено");
  return routine;
}

commands.scope.registerCommand({
  id: "ide.agent.bot.routines.list",
  title: "Расписания бота",
  description: "Возвращает расписания бота, следующий запуск, последний статус и ошибку.",
  run: () =>
    perform("list", async () => {
      await reload();
      return routines.value;
    }),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.create",
  title: "Создать расписание бота",
  description: "Добавляет interval, fixed_time или once расписание бота.",
  arguments: { name: "Название", prompt: "Промпт", schedule: "Объект расписания" },
  enabled: () => !busy.value,
  run: (value) => create(commandArgs(value)),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.update",
  title: "Изменить расписание бота",
  description: "Меняет название, промпт или расписание.",
  arguments: {
    routine: "ID расписания",
    name: "Название",
    prompt: "Промпт",
    schedule: "Расписание",
  },
  enabled: () => !busy.value,
  run: (value) => update(find(value), commandArgs(value)),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.delete",
  title: "Удалить расписание бота",
  description: "Удаляет расписание и его журнал запусков.",
  arguments: { routine: "ID расписания" },
  enabled: () => !busy.value,
  run: (value) => remove(find(value)),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.pause",
  title: "Приостановить расписание бота",
  description: "Запрещает новые автоматические запуски; уже идущий запуск не отменяется.",
  arguments: { routine: "ID расписания" },
  enabled: () => !busy.value,
  run: (value) => {
    const routine = find(value);
    return routine.enabled ? toggle(routine) : routine;
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.resume",
  title: "Возобновить расписание бота",
  description: "Возобновляет расписание и сбрасывает серию ошибок.",
  arguments: { routine: "ID расписания" },
  enabled: () => !busy.value,
  run: (value) => {
    const routine = find(value);
    return routine.enabled ? routine : toggle(routine);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.routine.run",
  title: "Запустить расписание сейчас",
  description: "Добавляет явный запуск в очередь бота; второй ожидающий запуск не создаётся.",
  arguments: { routine: "ID расписания", requestId: "Ключ идемпотентности" },
  enabled: () => !busy.value,
  run: (value) => {
    const args = commandArgs(value);
    return runNow(find(value), typeof args.requestId === "string" ? args.requestId : undefined);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.activity.list",
  title: "Активность расписаний бота",
  description: "Возвращает последние запуски расписаний, их статусы и ошибки.",
  run: () =>
    perform("activity", async () => {
      activity.value = await readBotActivity(props.bot.id);
      return activity.value;
    }),
});

watch(
  () => props.bot.id,
  () => {
    resetForm();
    openForm.value = false;
    routines.value = [];
    activity.value = [];
    error.value = "";
    void reload().catch(() => {});
  },
  { immediate: true },
);

onMounted(() => {
  window.addEventListener("projector:runs-changed", schedulePoll);
  window.addEventListener("projector:events-open", schedulePoll);
});
onBeforeUnmount(() => {
  clearTimeout(poll);
  window.removeEventListener("projector:runs-changed", schedulePoll);
  window.removeEventListener("projector:events-open", schedulePoll);
});
</script>

<template>
  <UiCard
    as="section"
    appearance="frame"
    class="routines-card"
    @focusin="activate"
    @pointerdown="activate"
  >
    <UiInline justify="between" wrap>
      <div>
        <h3>Расписания</h3>
        <UiHint>
          Проактивные запуски промпта в Home Chat. Очередь хранится на диске и переживает
          перезапуск; одновременно у бота один запуск и один ожидающий.
        </UiHint>
      </div>
      <UiButton
        size="sm"
        :busy="busy === 'list'"
        data-command="ide.agent.bot.routines.list"
        @click="commands.run('ide.agent.bot.routines.list')"
      >
        Обновить
      </UiButton>
    </UiInline>
    <p v-if="error" class="routine-error" role="alert">{{ error }}</p>

    <AgentBotRoutineForm
      v-if="openForm"
      :form="form"
      :editing="!!editing"
      :editing-id="editing"
      :busy="busy"
      :can-save="canSave"
      @submit="
        editing
          ? commands.run('ide.agent.bot.routine.update', { routine: editing })
          : commands.run('ide.agent.bot.routine.create')
      "
      @cancel="
        resetForm();
        openForm = false;
      "
    />
    <UiInline v-else>
      <UiButton
        appearance="solid"
        size="sm"
        @click="
          resetForm();
          openForm = true;
        "
      >
        Новое расписание
      </UiButton>
    </UiInline>

    <div v-if="routines.length" class="routine-list">
      <AgentBotRoutineItem
        v-for="routine in routines"
        :key="routine.id"
        :routine="routine"
        :busy="busy"
        @run="commands.run('ide.agent.bot.routine.run', { routine: routine.id })"
        @toggle="
          commands.run(
            routine.enabled ? 'ide.agent.bot.routine.pause' : 'ide.agent.bot.routine.resume',
            { routine: routine.id },
          )
        "
        @edit="startEdit(routine)"
        @delete="commands.run('ide.agent.bot.routine.delete', { routine: routine.id })"
      />
    </div>
    <UiHint v-else-if="!openForm">
      Расписаний пока нет. Создайте утренний brief или другой регулярный промпт.
    </UiHint>

    <AgentBotRoutineActivity :activity="activity" :loading="loading" />
  </UiCard>
</template>

<style scoped>
.routines-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.routines-card h3,
.routines-card h4 {
  margin: 0;
}
.routine-list {
  display: grid;
  gap: var(--sp-2);
}
.routine-error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
</style>
