<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { reactive, useId } from "vue";
import type { AgentBot, BotWait } from "@ai-projector/core/modules/agent-bot/index.ts";
import { cancelBotWait, createBotWait, readBotWaits } from "../api/work.ts";
import { formatRoutineDate, routineStatusLabel } from "../model/routines.ts";
import { useBotWorkList } from "../model/work-list.ts";

const props = defineProps<{ bot: AgentBot }>();
const {
  rows: waits,
  busy,
  loading,
  error,
  openForm,
  reload,
  perform,
} = useBotWorkList(() => props.bot.id, readBotWaits, "Не удалось загрузить ожидания");
const form = reactive({ kind: "wait" as "wait" | "reminder", prompt: "", minutes: 15 });
const commands = useCommandScope(`agent-bot-waits:${useId()}`, () => ({
  surface: "agentBotWaits",
  bot: props.bot.id,
  busy: busy.value,
}));
const activate = () => commands.scope.activate();

const create = (args: Record<string, unknown> = {}) =>
  perform("create", async () => {
    const minutes = Number(args.minutes ?? form.minutes);
    if (!Number.isFinite(minutes) || minutes <= 0)
      throw new Error("Укажите, через сколько минут напомнить");
    const data = await createBotWait(props.bot.id, {
      kind: typeof args.kind === "string" ? args.kind : form.kind,
      prompt: typeof args.prompt === "string" ? args.prompt : form.prompt,
      afterMs: Math.round(minutes * 60_000),
      ...(typeof args.itemId === "string" && args.itemId ? { itemId: args.itemId } : {}),
      ...(typeof args.requestId === "string" && args.requestId
        ? { requestId: args.requestId }
        : {}),
    });
    waits.value = data.waits;
    form.prompt = "";
    openForm.value = false;
    return data.wait;
  });

const cancel = (wait: BotWait) =>
  perform(wait.id, async () => {
    const data = await cancelBotWait(props.bot.id, wait.id);
    waits.value = data.waits;
    return data.wait;
  });

const find = (value: unknown): BotWait => {
  const wait = waits.value.find((entry) => entry.id === commandArgs(value).wait);
  if (!wait) throw new Error("Ожидание не найдено");
  return wait;
};

const idle = () => !busy.value;
const specs: Parameters<typeof commands.scope.registerCommand>[0][] = [
  {
    id: "ide.agent.bot.waits.list",
    title: "Ожидания бота",
    description: "Возвращает одноразовые ожидания и напоминания бота и обновляет список.",
    run: () => perform("list", async () => (await reload(), waits.value)),
  },
  {
    id: "ide.agent.bot.wait.create",
    title: "Создать ожидание бота",
    description: "Создаёт одноразовое пробуждение бота в Home Chat через выбранное время.",
    arguments: {
      prompt: "Промпт",
      kind: "wait или reminder",
      minutes: "Через сколько минут",
      requestId: "Ключ идемпотентности",
    },
    enabled: idle,
    run: (value: unknown) => create(commandArgs(value)),
  },
  {
    id: "ide.agent.bot.wait.cancel",
    title: "Отменить ожидание бота",
    description: "Отменяет ещё не выполненное ожидание или напоминание бота.",
    arguments: { wait: "ID ожидания" },
    enabled: idle,
    run: (value: unknown) => cancel(find(value)),
  },
];
for (const spec of specs) commands.scope.registerCommand(spec);
</script>

<template>
  <UiCard
    as="section"
    appearance="frame"
    class="waits-card"
    @focusin="activate"
    @pointerdown="activate"
  >
    <UiInline justify="between" wrap>
      <div>
        <h3>Ожидания и напоминания</h3>
        <UiHint>
          Одноразовые пробуждения бота в Home Chat. Переживают перезапуск; повтор с тем же requestId
          не создаёт дубль.
        </UiHint>
      </div>
      <UiButton
        size="sm"
        :busy="busy === 'list'"
        data-command="ide.agent.bot.waits.list"
        @click="commands.run('ide.agent.bot.waits.list')"
      >
        Обновить
      </UiButton>
    </UiInline>
    <p v-if="error" class="wait-error" role="alert">{{ error }}</p>
    <UiInline v-if="!openForm">
      <UiButton
        appearance="solid"
        size="sm"
        data-command="ide.agent.bot.wait.create"
        @click="openForm = true"
      >
        Новое ожидание
      </UiButton>
    </UiInline>
    <div v-else class="wait-form">
      <UiField v-slot="{ control }" label="вид">
        <UiControl v-bind="control" as="select" v-model="form.kind">
          <option value="wait">Ожидание</option>
          <option value="reminder">Напоминание</option>
        </UiControl>
      </UiField>
      <UiField v-slot="{ control }" label="через, минут">
        <UiControl v-bind="control" type="number" min="1" step="1" v-model.number="form.minutes" />
      </UiField>
      <UiField v-slot="{ control }" label="промпт">
        <UiControl
          v-bind="control"
          as="textarea"
          rows="3"
          v-model="form.prompt"
          placeholder="Проверь, завершилось ли задание, и сообщи итог."
        />
      </UiField>
      <UiInline wrap>
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy === 'create'"
          :disabled="!!busy || !form.prompt.trim()"
          data-command="ide.agent.bot.wait.create"
          @click="commands.run('ide.agent.bot.wait.create')"
        >
          Создать
        </UiButton>
        <UiButton size="sm" :disabled="!!busy" @click="openForm = false">Отмена</UiButton>
      </UiInline>
    </div>
    <div v-if="waits.length" class="wait-list">
      <article v-for="wait in waits" :key="wait.id" class="wait-row" :data-wait="wait.id">
        <UiInline justify="between" wrap>
          <strong>{{ wait.kind === "reminder" ? "Напоминание" : "Ожидание" }}</strong>
          <span class="status" :data-status="wait.status">{{
            routineStatusLabel(wait.status)
          }}</span>
        </UiInline>
        <p class="meta">{{ formatRoutineDate(wait.fireAt) }} · {{ wait.prompt }}</p>
        <p v-if="wait.resultPreview" class="meta">Итог: {{ wait.resultPreview }}</p>
        <p v-if="wait.error" class="wait-error" role="alert">{{ wait.error }}</p>
        <UiButton
          v-if="wait.status === 'pending' || wait.status === 'queued'"
          size="sm"
          :disabled="!!busy"
          data-command="ide.agent.bot.wait.cancel"
          @click="commands.run('ide.agent.bot.wait.cancel', { wait: wait.id })"
        >
          Отменить
        </UiButton>
      </article>
    </div>
    <UiHint v-else-if="!loading && !openForm">
      Ожиданий пока нет. Создайте одноразовое напоминание или отложенный шаг.
    </UiHint>
  </UiCard>
</template>

<style scoped>
.waits-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.waits-card h3 {
  margin: 0;
}
.wait-list,
.wait-form,
.wait-row {
  display: grid;
  gap: var(--sp-2);
}
.wait-row {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  padding: var(--sp-3);
}
.status {
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 1px 6px;
  font-size: var(--fs-2xs);
}
.status[data-status="failed"],
.status[data-status="interrupted"],
.status[data-status="missed"],
.status[data-status="skipped"] {
  color: var(--err);
  border-color: color-mix(in srgb, var(--err) 50%, var(--line));
}
.status[data-status="succeeded"] {
  color: var(--ok, var(--text));
}
.meta,
.wait-error {
  margin: 0;
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.meta {
  color: var(--text-2);
}
.wait-error {
  color: var(--err);
}
</style>
