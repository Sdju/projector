<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { GitOverview } from "@ai-projector/core/modules/workspace/index.ts";
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import ContextMenu from "../../../../../common/ui/ContextMenu.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiMessage from "../../../../../common/ui/UiMessage.vue";
import type { ContextMenuItem } from "../../../../../common/ui/context-menu.ts";
import {
  commandArgs,
  optionalStringArg,
  useCommandRegistrar,
  type useCommandScope,
} from "../../../../../common/utilities/commands.ts";
import { notify } from "../../../../../common/utilities/notice.ts";
import {
  commitWorkspaceGit,
  generateWorkspaceCommitMessage,
} from "../../../../workspace-api/index.ts";
import type { GitBranchesState } from "../lib/git-branches.ts";
import type { GitOverviewState } from "../lib/git-overview.ts";

const props = defineProps<{
  projectId: string;
  overview: GitOverviewState;
  branches: GitBranchesState;
  commands: ReturnType<typeof useCommandScope>;
  busy: boolean;
  prepare: (action: string, paths: string[]) => Promise<void>;
  invalidate: () => void;
  applied: (action: string, paths: string[]) => Promise<void>;
}>();

const message = ref("");
const error = ref("");
const committing = ref(false);
const generating = ref(false);
const input = ref<HTMLTextAreaElement>();
const anchor = ref<HTMLElement>();
const menu = ref<InstanceType<typeof ContextMenu>>();
let generateToken = 0;

const changes = computed(() => props.overview.git.value.changes);
const hasConflict = (change: GitOverview["changes"][number]) =>
  change.index === "U" ||
  change.worktree === "U" ||
  ["AA", "DD"].includes(change.index + change.worktree);
const conflicts = computed(() => changes.value.some(hasConflict));
const stagedCount = computed(
  () => changes.value.filter((change) => change.index !== " " && change.index !== "?").length,
);
const workingCount = computed(
  () => changes.value.filter((change) => change.worktree !== " ").length,
);
const stageAllByDefault = computed(() => stagedCount.value === 0 && workingCount.value > 0);
const canSync = computed(() => {
  const { state } = props.branches;
  return (
    state.value.available &&
    state.value.remotes.length > 0 &&
    !state.value.detached &&
    state.value.branches.some((branch) => branch.current)
  );
});
const canCommit = computed(
  () =>
    !props.busy &&
    !committing.value &&
    !conflicts.value &&
    message.value.trim().length > 0 &&
    (stagedCount.value > 0 || workingCount.value > 0),
);
const primaryLabel = computed(() =>
  stagedCount.value > 0 ? `Коммит (${stagedCount.value})` : `Коммит всех (${workingCount.value})`,
);

function resize() {
  const el = input.value;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(Math.max(el.scrollHeight, 52), 144)}px`;
}

watch(message, () => {
  error.value = "";
  void nextTick(resize);
});
watch(
  () => props.projectId,
  () => {
    generateToken++;
    generating.value = false;
    message.value = "";
    error.value = "";
  },
);

async function runCommit(options: {
  message?: string;
  stageAll?: boolean;
  amend?: boolean;
  push?: boolean;
}) {
  const text = (options.message ?? message.value).trim();
  if (!text) throw new Error("Введите сообщение коммита");
  const stageAll = options.stageAll ?? (!options.amend && stageAllByDefault.value);
  const paths = stageAll
    ? changes.value.map((change) => change.path)
    : changes.value
        .filter((change) => change.index !== " " && change.index !== "?")
        .map((change) => change.path);

  error.value = "";
  committing.value = true;
  try {
    await props.prepare("commit", paths);
    props.invalidate();
    const result = await commitWorkspaceGit(props.projectId, {
      message: text,
      stageAll,
      amend: options.amend === true,
    });
    props.overview.apply(result.overview);
    await props.applied("commit", paths);
    if (options.message === undefined) message.value = "";
    notify(
      anchor.value,
      options.amend ? `Коммит ${result.hash} обновлён` : `Коммит ${result.hash}`,
    );
    if (options.push && canSync.value) {
      await props.branches.load();
      await props.commands.run("ide.git.sync.push");
    }
    return result;
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Не удалось создать коммит";
    throw err;
  } finally {
    committing.value = false;
  }
}

async function runGenerate(options: { stageAll?: boolean } = {}) {
  const token = ++generateToken;
  error.value = "";
  generating.value = true;
  try {
    const result = await generateWorkspaceCommitMessage(props.projectId, {
      stageAll: options.stageAll ?? stageAllByDefault.value,
    });
    if (token !== generateToken) return;
    message.value = result.message;
    await nextTick();
    resize();
    input.value?.focus();
    return result;
  } catch (err) {
    if (token === generateToken)
      error.value = err instanceof Error ? err.message : "Не удалось сгенерировать сообщение";
    throw err;
  } finally {
    if (token === generateToken) generating.value = false;
  }
}

const register = useCommandRegistrar(props.commands.scope);
register(
  "ide.git.commit",
  "Создать коммит",
  "Создаёт коммит в Git с указанным сообщением. Без message берёт текст из поля коммита; при stageAll: true предварительно добавляет все рабочие изменения; при push: true сразу отправляет коммит в upstream.",
  (value) => {
    const args = commandArgs(value);
    const text = optionalStringArg(args, "message");
    return runCommit({
      message: text,
      stageAll: typeof args.stageAll === "boolean" ? args.stageAll : undefined,
      amend: args.amend === true,
      push: args.push === true,
    });
  },
  {
    message: "Текст сообщения коммита; без него берётся черновик из поля",
    stageAll: "true — добавить все рабочие изменения перед коммитом",
    amend: "true — дополнить последний коммит",
    push: "true — сразу отправить коммит в upstream",
  },
  (value) => {
    if (props.busy || committing.value || conflicts.value) return false;
    const args = commandArgs(value);
    const text = (optionalStringArg(args, "message") ?? message.value).trim();
    if (!text) return false;
    if (args.amend === true) return true;
    return stagedCount.value > 0 || workingCount.value > 0;
  },
);
register(
  "ide.git.commit.generate",
  "Сгенерировать сообщение коммита",
  "Генерирует черновик сообщения коммита по подготовленным или рабочим изменениям и подставляет его в поле коммита.",
  (value) => {
    const args = commandArgs(value);
    return runGenerate({
      stageAll: typeof args.stageAll === "boolean" ? args.stageAll : undefined,
    });
  },
  {
    stageAll: "true — описывать все изменения, а не только Staged",
  },
  () => !props.busy && !committing.value && !generating.value && changes.value.length > 0,
);

const menuItems = computed<ContextMenuItem[]>(() => {
  const { item } = props.commands;
  const baseArgs = { stageAll: stageAllByDefault.value };
  return [
    item("ide.git.commit", baseArgs, { label: primaryLabel.value }),
    ...(canSync.value
      ? [
          item(
            "ide.git.commit",
            { ...baseArgs, push: true },
            {
              label: stagedCount.value > 0 ? "Коммит и отправить" : "Коммит всех и отправить",
            },
          ),
        ]
      : []),
    item(
      "ide.git.commit",
      { stageAll: stageAllByDefault.value, amend: true },
      { label: "Дополнить последний коммит (amend)", separator: true },
    ),
  ];
});

function openMenu(event: MouseEvent | KeyboardEvent) {
  props.commands.scope.activate();
  void menu.value?.open(event);
}

function submitPrimary() {
  if (!canCommit.value) return;
  props.commands.run("ide.git.commit", { stageAll: stageAllByDefault.value });
}

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    submitPrimary();
  }
}
</script>

<template>
  <section ref="anchor" class="commit-box" aria-label="Создание коммита">
    <div class="composer" :class="{ disabled: busy || committing }">
      <textarea
        ref="input"
        v-model="message"
        rows="2"
        class="message"
        placeholder="Сообщение коммита (Ctrl+Enter)"
        aria-label="Сообщение коммита"
        :disabled="busy || committing"
        @keydown.stop="onKeydown"
      />
      <UiButton
        shape="icon"
        size="sm"
        appearance="quiet"
        class="generate-btn"
        :busy="generating"
        :disabled="busy || committing || !changes.length"
        :title="
          stagedCount > 0
            ? 'Сгенерировать сообщение по Staged'
            : 'Сгенерировать сообщение по изменениям'
        "
        aria-label="Сгенерировать сообщение коммита"
        data-command="ide.git.commit.generate"
        @click="commands.run('ide.git.commit.generate')"
      >
        <ProjectorIcon name="sparkles" aria-hidden="true" />
      </UiButton>
    </div>
    <div class="commit-split" role="group" aria-label="Действия коммита">
      <UiButton
        size="sm"
        appearance="solid"
        class="commit-primary"
        :busy="committing"
        :disabled="!canCommit"
        data-command="ide.git.commit"
        @click="submitPrimary"
      >
        {{ primaryLabel }}
      </UiButton>
      <UiButton
        size="sm"
        appearance="solid"
        class="commit-caret"
        :disabled="!canCommit"
        title="Варианты коммита"
        aria-label="Варианты коммита"
        @click="openMenu"
      >
        <ProjectorIcon name="chevron-down" class="caret-icon" aria-hidden="true" />
      </UiButton>
    </div>
    <UiMessage v-if="conflicts" tone="muted" size="xs" flush class="commit-note">
      Сначала разрешите конфликты слияния.
    </UiMessage>
    <UiMessage v-else-if="error" tone="danger" size="xs" role="alert" flush class="commit-note">
      {{ error }}
    </UiMessage>
    <ContextMenu ref="menu" :items="menuItems" label="Действия коммита" />
  </section>
</template>

<style scoped>
.commit-box {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.composer {
  position: relative;
  display: flex;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-2);
  transition: border-color var(--t-fast);
}
.composer:focus-within {
  border-color: var(--line-strong);
}
.composer.disabled {
  opacity: 0.65;
}
.message {
  width: 100%;
  min-height: 52px;
  max-height: 144px;
  padding: 6px 32px 6px 8px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: var(--fs-xs) / 1.4 var(--sans);
  resize: none;
  outline: none;
}
.message::placeholder {
  color: var(--faint);
}
.generate-btn {
  position: absolute;
  right: 3px;
  bottom: 3px;
  color: var(--muted);
}
.generate-btn:hover:not(:disabled) {
  color: var(--accent);
}
.commit-split {
  display: flex;
  align-items: stretch;
  border-radius: var(--r-sm);
  overflow: hidden;
}
.commit-primary {
  flex: 1;
  min-width: 0;
  border-radius: 0;
}
.commit-caret {
  flex-shrink: 0;
  padding: 0 7px;
  border-radius: 0;
  border-left: 1px solid color-mix(in srgb, var(--bg) 25%, transparent);
}
.caret-icon {
  width: 12px;
  height: 12px;
}
.commit-note {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
