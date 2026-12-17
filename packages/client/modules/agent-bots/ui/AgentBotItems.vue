<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { computed, reactive, useId } from "vue";
import {
  BOT_ITEM_STATUSES,
  botItemStatusLabel,
  type AgentBot,
  type BotItem,
  type BotItemLink,
  type BotItemStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  answerBotItem,
  commentBotItem,
  createBotItem,
  deleteBotItem,
  readBotItems,
  updateBotItem,
} from "../api/work.ts";
import { useBotWorkList } from "../model/work-list.ts";

const props = defineProps<{ bot: AgentBot }>();
const {
  rows: items,
  busy,
  loading,
  error,
  openForm,
  reload,
  perform,
} = useBotWorkList(() => props.bot.id, readBotItems, "Не удалось загрузить обязательства");
const form = reactive({ title: "", doneMeans: "", status: "planned" as BotItemStatus });
const comments = reactive<Record<string, string>>({});
const answers = reactive<Record<string, string>>({});
const commands = useCommandScope(`agent-bot-items:${useId()}`, () => ({
  surface: "agentBotItems",
  bot: props.bot.id,
  busy: busy.value,
}));
const activate = () => commands.scope.activate();
const canSave = computed(() => !!form.title.trim() && !busy.value);
const quickStatuses: { status: BotItemStatus; label: string }[] = [
  { status: "working", label: "В работу" },
  { status: "waiting", label: "Ждёт" },
  { status: "done", label: "Готово" },
  { status: "canceled", label: "Отменить" },
];

const linkLabel = (link: BotItemLink) => {
  const target = link.kind === "pr" || link.kind === "url" ? link.url : link.id;
  return `${link.kind}: ${link.label ? `${link.label} (${target})` : target}`;
};

const find = (value: unknown): BotItem => {
  const item = items.value.find((entry) => entry.id === commandArgs(value).item);
  if (!item) throw new Error("Обязательство не найдено");
  return item;
};

const create = (args: Record<string, unknown> = {}) =>
  perform("create", async () => {
    const data = await createBotItem(props.bot.id, {
      title: typeof args.title === "string" ? args.title : form.title,
      doneMeans: typeof args.doneMeans === "string" ? args.doneMeans : form.doneMeans,
      status: typeof args.status === "string" ? args.status : form.status,
      ...(typeof args.question === "string" && args.question.trim()
        ? { question: args.question }
        : {}),
    });
    items.value = data.items;
    Object.assign(form, { title: "", doneMeans: "", status: "planned" });
    openForm.value = false;
    return data.item;
  });

const update = (item: BotItem, args: Record<string, unknown> = {}) =>
  perform(item.id, async () => {
    const patch = Object.fromEntries(
      Object.entries(args).filter(([key]) => key !== "item" && key !== "bot"),
    );
    const data = await updateBotItem(props.bot.id, item.id, patch);
    if (data.items) items.value = data.items;
    else await reload().catch(() => {});
    return data.item;
  });

const comment = (item: BotItem, args: Record<string, unknown> = {}) =>
  perform(item.id, async () => {
    const text = typeof args.text === "string" ? args.text : comments[item.id] || "";
    const data = await commentBotItem(props.bot.id, item.id, text);
    comments[item.id] = "";
    await reload().catch(() => {});
    return data.item;
  });

const answer = (item: BotItem, args: Record<string, unknown> = {}) =>
  perform(item.id, async () => {
    const text = typeof args.text === "string" ? args.text : answers[item.id] || "";
    const data = await answerBotItem(props.bot.id, item.id, { text });
    answers[item.id] = "";
    await reload().catch(() => {});
    return data.item;
  });

const remove = (item: BotItem) => {
  if (!window.confirm(`Удалить обязательство «${item.title}»?`)) return Promise.resolve();
  return perform(item.id, async () => {
    items.value = (await deleteBotItem(props.bot.id, item.id)).items;
  });
};

const idle = () => !busy.value;
const specs: Parameters<typeof commands.scope.registerCommand>[0][] = [
  {
    id: "ide.agent.bot.items.list",
    title: "Обязательства бота",
    description: "Возвращает обязательства бота и обновляет список в карточке.",
    run: () => perform("list", async () => (await reload(), items.value)),
  },
  {
    id: "ide.agent.bot.item.create",
    title: "Создать обязательство",
    description: "Создаёт обязательство бота с названием, критерием готовности и статусом.",
    arguments: { title: "Название", doneMeans: "Что значит готово", status: "Статус" },
    enabled: idle,
    run: (value: unknown) => create(commandArgs(value)),
  },
  {
    id: "ide.agent.bot.item.update",
    title: "Изменить обязательство",
    description: "Меняет статус, название, критерий готовности, ссылки или вопрос.",
    arguments: { item: "ID обязательства", status: "Новый статус" },
    enabled: idle,
    run: (value: unknown) => update(find(value), commandArgs(value)),
  },
  {
    id: "ide.agent.bot.item.comment",
    title: "Комментарий обязательства",
    description: "Добавляет комментарий пользователя к обязательству.",
    arguments: { item: "ID обязательства", text: "Текст" },
    enabled: idle,
    run: (value: unknown) => comment(find(value), commandArgs(value)),
  },
  {
    id: "ide.agent.bot.item.answer",
    title: "Ответить на вопрос обязательства",
    description: "Передаёт ответ боту и переводит обязательство в работу.",
    arguments: { item: "ID обязательства", text: "Ответ" },
    enabled: idle,
    run: (value: unknown) => answer(find(value), commandArgs(value)),
  },
  {
    id: "ide.agent.bot.item.delete",
    title: "Удалить обязательство",
    description: "Удаляет запись обязательства после подтверждения.",
    arguments: { item: "ID обязательства" },
    enabled: idle,
    run: (value: unknown) => remove(find(value)),
  },
];
for (const spec of specs) commands.scope.registerCommand(spec);
</script>

<template>
  <UiCard
    as="section"
    appearance="frame"
    class="items-card"
    @focusin="activate"
    @pointerdown="activate"
  >
    <UiInline justify="between" wrap>
      <div>
        <h3>Обязательства</h3>
        <UiHint>
          Что бот обещал довести до результата. Ссылки ведут на задания, workflow и PR; вопрос
          needs-user появляется в центре работ.
        </UiHint>
      </div>
      <UiButton
        size="sm"
        :busy="busy === 'list'"
        data-command="ide.agent.bot.items.list"
        @click="commands.run('ide.agent.bot.items.list')"
      >
        Обновить
      </UiButton>
    </UiInline>
    <p v-if="error" class="item-error" role="alert">{{ error }}</p>
    <UiInline v-if="!openForm">
      <UiButton
        appearance="solid"
        size="sm"
        data-command="ide.agent.bot.item.create"
        @click="openForm = true"
      >
        Новое обязательство
      </UiButton>
    </UiInline>
    <div v-else class="item-form">
      <UiField v-slot="{ control }" label="название">
        <UiControl v-bind="control" v-model="form.title" placeholder="Довести PR до готовности" />
      </UiField>
      <UiField v-slot="{ control }" label="что значит готово">
        <UiControl
          v-bind="control"
          v-model="form.doneMeans"
          placeholder="Тесты зелёные, diff проверен"
        />
      </UiField>
      <UiField v-slot="{ control }" label="статус">
        <UiControl v-bind="control" as="select" v-model="form.status">
          <option v-for="status in BOT_ITEM_STATUSES" :key="status" :value="status">
            {{ botItemStatusLabel(status) }}
          </option>
        </UiControl>
      </UiField>
      <UiInline wrap>
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy === 'create'"
          :disabled="!canSave"
          data-command="ide.agent.bot.item.create"
          @click="commands.run('ide.agent.bot.item.create')"
        >
          Создать
        </UiButton>
        <UiButton size="sm" :disabled="!!busy" @click="openForm = false">Отмена</UiButton>
      </UiInline>
    </div>
    <div v-if="items.length" class="item-list">
      <article v-for="item in items" :key="item.id" class="item-row" :data-item="item.id">
        <UiInline justify="between" wrap>
          <strong>{{ item.title }}</strong>
          <span class="status" :data-status="item.status">{{
            botItemStatusLabel(item.status)
          }}</span>
        </UiInline>
        <p v-if="item.doneMeans" class="meta">Готово: {{ item.doneMeans }}</p>
        <ul v-if="item.links.length" class="links">
          <li v-for="(link, index) in item.links" :key="`${link.kind}-${index}`">
            {{ linkLabel(link) }}
          </li>
        </ul>
        <p v-if="item.status === 'needs-user' && item.question" class="question">
          Вопрос: {{ item.question }}
        </p>
        <div v-if="item.status === 'needs-user'" class="answer">
          <input
            v-model="answers[item.id]"
            class="input"
            :disabled="!!busy"
            placeholder="Ответ боту"
            :aria-label="`Ответ по обязательству ${item.title}`"
          />
          <UiButton
            size="sm"
            :busy="busy === item.id"
            :disabled="!!busy || !(answers[item.id] || '').trim()"
            data-command="ide.agent.bot.item.answer"
            @click="
              commands.run('ide.agent.bot.item.answer', { item: item.id, text: answers[item.id] })
            "
          >
            Ответить
          </UiButton>
        </div>
        <div v-if="item.comments.length" class="comments">
          <p v-for="entry in item.comments.slice(-5)" :key="entry.id" class="comment">
            <span class="author">
              {{ entry.author === "user" ? "Вы" : entry.author === "bot" ? "Бот" : "Система" }}:
            </span>
            {{ entry.text }}
          </p>
        </div>
        <div class="comment-form">
          <input
            v-model="comments[item.id]"
            class="input"
            :disabled="!!busy"
            placeholder="Комментарий"
            :aria-label="`Комментарий к ${item.title}`"
          />
          <UiButton
            size="sm"
            :busy="busy === item.id"
            :disabled="!!busy || !(comments[item.id] || '').trim()"
            data-command="ide.agent.bot.item.comment"
            @click="
              commands.run('ide.agent.bot.item.comment', { item: item.id, text: comments[item.id] })
            "
          >
            Добавить
          </UiButton>
        </div>
        <UiInline wrap>
          <UiButton
            v-for="action in quickStatuses"
            v-show="item.status !== action.status"
            :key="action.status"
            size="sm"
            :disabled="!!busy"
            data-command="ide.agent.bot.item.update"
            @click="
              commands.run('ide.agent.bot.item.update', { item: item.id, status: action.status })
            "
          >
            {{ action.label }}
          </UiButton>
          <UiButton
            size="sm"
            tone="danger"
            :disabled="!!busy"
            data-command="ide.agent.bot.item.delete"
            @click="commands.run('ide.agent.bot.item.delete', { item: item.id })"
          >
            Удалить
          </UiButton>
        </UiInline>
      </article>
    </div>
    <UiHint v-else-if="!loading && !openForm">
      Обязательств пока нет. Опишите результат, который бот должен довести до конца.
    </UiHint>
  </UiCard>
</template>

<style scoped>
.items-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.items-card h3 {
  margin: 0;
}
.item-list,
.item-form,
.item-row {
  display: grid;
  gap: var(--sp-2);
}
.item-row {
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
.status[data-status="needs-user"] {
  color: var(--warn);
  border-color: color-mix(in srgb, var(--warn) 50%, var(--line));
}
.status[data-status="done"] {
  color: var(--ok, var(--text));
}
.meta,
.question,
.comment,
.item-error {
  margin: 0;
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.meta,
.comment {
  color: var(--text-2);
}
.item-error {
  color: var(--err);
}
.links {
  margin: 0;
  padding-left: 18px;
  color: var(--text-2);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.answer,
.comment-form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.input {
  flex: 1;
  min-width: 140px;
  height: 28px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 0 var(--sp-2);
  background: var(--bg);
  color: var(--text);
  font-size: var(--fs-xs);
}
.comments {
  display: grid;
  gap: 2px;
}
.author {
  color: var(--muted);
}
</style>
