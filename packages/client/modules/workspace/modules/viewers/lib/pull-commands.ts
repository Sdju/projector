import type { Ref } from "vue";
import type { PullRequestDetail } from "@ai-projector/core/modules/workspace/index.ts";
import {
  commandArgs,
  type CommandScope,
  type useCommandRegistrar,
} from "../../../../../common/utilities/commands.ts";

export interface PullCommandDeps {
  scope: CommandScope;
  register: ReturnType<typeof useCommandRegistrar>;
  clearError: () => void;
  reload: () => void;
  openChangesTree: () => void;
  openFile: (path: string, pinned?: boolean) => void;
  textFiles: Ref<PullRequestDetail["files"]>;
  expanded: Ref<Set<string>>;
  toggleFile: (path: string, open?: boolean) => Promise<void>;
  openPipeline: () => void;
  openJob: (job: { id: number; title: string }) => void;
  canApprove: Ref<boolean>;
  canUnapprove: Ref<boolean>;
  approving: Ref<boolean>;
  canWrite: Ref<boolean>;
  submittingComment: Ref<boolean>;
  replyingId: Ref<string>;
  resolvingId: Ref<string>;
  runApprove: (approve: boolean) => Promise<void>;
  runCreateComment: (body: string, thread?: boolean) => Promise<unknown>;
  runReply: (discussionId: string, body: string) => Promise<unknown>;
  runResolve: (discussionId: string, resolved: boolean) => Promise<unknown>;
}

export function registerPullCommands(deps: PullCommandDeps): void {
  const { register, expanded, textFiles } = deps;
  register(
    "ide.mergeRequest.refresh",
    "Обновить merge request",
    "Перечитывает состояние, ревью, обсуждение и изменённые файлы merge request.",
    () => {
      deps.clearError();
      deps.reload();
    },
  );
  register(
    "ide.mergeRequest.files.open",
    "Дерево изменений merge request",
    "Открывает временный раздел боковой панели с деревом изменённых файлов merge request.",
    () => deps.openChangesTree(),
  );
  register(
    "ide.mergeRequest.file.open",
    "Открыть изменения файла merge request",
    "Открывает файл merge request отдельной вкладкой base → head.",
    (value) => {
      const { path, pinned } = commandArgs(value);
      if (typeof path !== "string" || !path) throw new Error("Укажите path файла");
      deps.openFile(path, pinned === true);
    },
    {
      path: "string: путь файла в merge request",
      pinned: "boolean (необязательно): true — постоянная вкладка",
    },
  );
  register(
    "ide.mergeRequest.file.toggle",
    "Раскрыть изменения файла merge request",
    "Раскрывает diff файла прямо в карточке merge request.",
    async (value) => {
      const { path, open } = commandArgs(value);
      if (typeof path !== "string" || !path) throw new Error("Укажите path файла");
      if (open !== undefined && typeof open !== "boolean")
        throw new Error("open должен быть boolean");
      await deps.toggleFile(path, open as boolean | undefined);
    },
    { path: "string: путь файла", open: "boolean (необязательно): true/false" },
  );
  register(
    "ide.mergeRequest.files.toggleAll",
    "Раскрыть или свернуть все файлы merge request",
    "Раскрывает diff всех текстовых файлов merge request или сворачивает их.",
    async (value) => {
      const { open } = commandArgs(value);
      const expand = typeof open === "boolean" ? open : expanded.value.size === 0;
      if (!expand) {
        expanded.value.clear();
        return;
      }
      await Promise.all(textFiles.value.map((file) => deps.toggleFile(file.path, true)));
    },
    { open: "boolean (необязательно): true — раскрыть всё, false — свернуть" },
  );
  register(
    "ide.mergeRequest.pipeline.open",
    "Открыть pipeline merge request",
    "Открывает вкладку последнего pipeline источника merge request.",
    () => deps.openPipeline(),
  );
  register(
    "ide.mergeRequest.pipeline.job.open",
    "Открыть джоб merge request",
    "Открывает вкладку джоба pipeline merge request.",
    (value) => {
      const { id, title } = commandArgs(value);
      if (typeof id !== "number") throw new Error("Укажите номер джоба");
      deps.openJob({ id, title: typeof title === "string" ? title : "" });
    },
    { id: "number: номер джоба", title: "string (необязательно): заголовок" },
  );
  deps.scope.registerCommand({
    id: "ide.mergeRequest.approve",
    title: "Одобрить merge request",
    description: "Ставит одобрение (Approve) на текущий merge request.",
    enabled: () => deps.canApprove.value && !deps.approving.value,
    run: () => deps.runApprove(true),
  });
  deps.scope.registerCommand({
    id: "ide.mergeRequest.unapprove",
    title: "Снять одобрение merge request",
    description: "Снимает ваше одобрение (Unapprove) с текущего merge request.",
    enabled: () => deps.canUnapprove.value && !deps.approving.value,
    run: () => deps.runApprove(false),
  });
  deps.scope.registerCommand({
    id: "ide.mergeRequest.comment.create",
    title: "Написать комментарий в merge request",
    description:
      "Добавляет комментарий или начинает новое обсуждение (требующее решения) в merge request.",
    arguments: {
      body: "string: текст комментария (Markdown)",
      thread: "boolean (необязательно): true — начать решаемое обсуждение (тред)",
    },
    enabled: () => deps.canWrite.value && !deps.submittingComment.value,
    run: (value) => {
      const { body, thread } = commandArgs(value);
      if (typeof body !== "string" || !body.trim()) throw new Error("Введите текст комментария");
      return deps.runCreateComment(body, thread === true);
    },
  });
  deps.scope.registerCommand({
    id: "ide.mergeRequest.discussion.reply",
    title: "Ответить в обсуждении merge request",
    description: "Добавляет ответ в существующий тред обсуждения merge request.",
    arguments: {
      discussionId: "string: идентификатор обсуждения",
      body: "string: текст ответа (Markdown)",
    },
    enabled: () => deps.canWrite.value && !deps.replyingId.value,
    run: (value) => {
      const { discussionId, body } = commandArgs(value);
      if (typeof discussionId !== "string" || !discussionId)
        throw new Error("Укажите discussionId обсуждения");
      if (typeof body !== "string" || !body.trim()) throw new Error("Введите текст ответа");
      return deps.runReply(discussionId, body);
    },
  });
  deps.scope.registerCommand({
    id: "ide.mergeRequest.discussion.resolve",
    title: "Решить или открыть обсуждение merge request",
    description: "Помечает обсуждение merge request как решённое или снимает решение.",
    arguments: {
      discussionId: "string: идентификатор обсуждения",
      resolved: "boolean: true — решить, false — открыть снова",
    },
    enabled: () => deps.canWrite.value && !deps.resolvingId.value,
    run: (value) => {
      const { discussionId, resolved } = commandArgs(value);
      if (typeof discussionId !== "string" || !discussionId)
        throw new Error("Укажите discussionId обсуждения");
      if (typeof resolved !== "boolean") throw new Error("Укажите resolved (true/false)");
      return deps.runResolve(discussionId, resolved);
    },
  });
}
