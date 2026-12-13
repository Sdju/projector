<script setup lang="ts">
import { computed } from "vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { commandArgs, useCommandScope } from "../../../../../common/utilities/commands.ts";
import {
  clearFailures,
  dismissFailure,
  failures,
  type Failure,
} from "../../../../../common/utilities/notice.ts";
import { countRu } from "../../../../../common/utilities/plural.ts";
import AgentInboxError from "./AgentInboxError.vue";

/** Ошибки команд и панелей этой вкладки: их можно прочитать после закрытия карточки. */
const commands = useCommandScope("agent-inbox-errors", () => ({
  surface: "inbox",
  errors: failures.value.length,
}));
const count = computed(() => countRu(failures.value.length, "ошибка", "ошибки", "ошибок"));

commands.scope.registerCommand({
  id: "ide.inbox.errors.clear",
  title: "Очистить ошибки",
  description:
    "Убирает из центра работ сообщения об ошибках команд и панелей этой вкладки; сами панели ошибку не теряют.",
  enabled: () => failures.value.length > 0,
  run: () => clearFailures(),
});
commands.scope.registerCommand({
  id: "ide.inbox.error.dismiss",
  palette: false,
  title: "Убрать ошибку из списка",
  description:
    "Скрывает одну запись об ошибке из центра работ; карточка ошибки закрывается отдельно.",
  arguments: { id: "string: идентификатор ошибки из центра работ" },
  run: (value) => {
    const id = Number(commandArgs(value).id);
    if (!Number.isInteger(id)) throw new Error("id должен быть числом");
    dismissFailure(id);
  },
});

function dismiss(failure: Failure) {
  commands.run("ide.inbox.error.dismiss", { id: String(failure.id) });
}
</script>

<template>
  <section
    v-if="failures.length"
    class="group"
    @pointerdown="commands.scope.activate()"
    @keydown="commands.keydown"
  >
    <header class="group-head">
      <span class="project">Ошибки</span>
      <span class="group-alert">{{ count }}</span>
      <UiButton
        size="sm"
        appearance="quiet"
        class="group-clear"
        title="Очистить ошибки"
        data-command="ide.inbox.errors.clear"
        @click="commands.run('ide.inbox.errors.clear')"
        >Очистить</UiButton
      >
    </header>
    <AgentInboxError
      v-for="failure in failures"
      :key="failure.id"
      :failure="failure"
      @dismiss="dismiss(failure)"
    />
  </section>
</template>

<style scoped>
.group {
  display: grid;
  min-width: 0;
  margin-top: var(--sp-2);
}
.group-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.project {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-alert {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.group-clear {
  min-height: 0;
  height: 20px;
  margin-left: auto;
  padding: 0 var(--sp-1);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
</style>
