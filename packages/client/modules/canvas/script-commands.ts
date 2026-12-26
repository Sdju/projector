import type { Ref } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { commandIsSafe } from "@ai-projector/core/modules/ide/index.ts";
import { confirmDialog } from "../../common/utilities/dialog.ts";
import type { CommandHost, CommandScope } from "../ui/commands/index.ts";

export interface CanvasScriptApi {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly archived: boolean;
  readonly data: Record<string, unknown>;
  readonly runs: Readonly<Record<string, string>>;
  run(blockId: string): Promise<unknown>;
  exec<T = unknown>(commandId: string, args?: unknown): Promise<T>;
}

export interface CanvasCommandBridgeOptions {
  doc: Ref<CanvasDocument | undefined>;
  projectId: () => string;
  commandHost?: CommandHost;
  isUserActivated?: () => boolean;
  confirm?: (commandId: string, title: string) => Promise<boolean>;
}

export function cloneJson<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameJsonValue(item, right[index]))
    );
  }
  if (typeof left === "object") {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;
    const aKeys = Object.keys(a).filter((key) => a[key] !== undefined);
    const bKeys = Object.keys(b).filter((key) => b[key] !== undefined);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key) => Object.hasOwn(b, key) && sameJsonValue(a[key], b[key]))
    );
  }
  return false;
}

const defaultActivated = () => {
  if (typeof navigator === "undefined" || !("userActivation" in navigator)) return true;
  const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
  return ua ? Boolean(ua.isActive) : true;
};

const DIRECT_WORKFLOW_COMMANDS = new Set([
  "ide.workflow.run",
  "ide.workflow.stop",
  "ide.workflow.pause",
  "ide.workflow.resume",
  "ide.workflow.retryStep",
  "ide.workflow.changeExecutor",
  "ide.workflow.answer",
]);

const defaultConfirm = (commandId: string, title: string) =>
  confirmDialog({
    title: `Выполнить команду «${commandId}»?`,
    message: `Скрипт Canvas «${title}» запрашивает выполнение изменяющей команды IDE.`,
    items: [commandId],
    confirmLabel: "Выполнить",
  });

export interface CanvasChildScopeMeta {
  blockId?: () => string | undefined;
  runId?: () => string | undefined;
}

export function createCanvasCommandBridge(options: CanvasCommandBridgeOptions) {
  const {
    doc,
    projectId,
    commandHost,
    isUserActivated = defaultActivated,
    confirm = defaultConfirm,
  } = options;
  const childScopes = new Map<CommandScope, CanvasChildScopeMeta>();

  function pickChildScope(id: string, args: unknown): CommandScope | undefined {
    const target =
      args && typeof args === "object"
        ? (args as { blockId?: unknown; runId?: unknown })
        : undefined;
    const wantBlockId = typeof target?.blockId === "string" ? target.blockId : undefined;
    const wantRunId = typeof target?.runId === "string" ? target.runId : undefined;
    let fallback: CommandScope | undefined;
    for (const [child, meta] of childScopes) {
      if (wantBlockId && meta.blockId?.() !== wantBlockId) continue;
      if (wantRunId && meta.runId?.() !== wantRunId) continue;
      const info = child.describe(id, args);
      if (!info) continue;
      if (info.enabled) return child;
      fallback ??= child;
    }
    return fallback;
  }

  async function exec<T = unknown>(commandId: string, args?: unknown): Promise<T> {
    const id = typeof commandId === "string" ? commandId.trim() : "";
    if (!id.startsWith("ide.")) throw new Error(`Недопустимая команда IDE: «${String(commandId)}»`);
    if (!commandIsSafe(id)) {
      if (doc.value?.archived) {
        throw new Error("Архивный Canvas не может выполнять изменяющие команды.");
      }
      if (!isUserActivated()) {
        throw new Error(
          "Изменяющие команды IDE из скрипта Canvas можно вызывать только по действию пользователя.",
        );
      }
      const direct = id.startsWith("ide.canvas.") || DIRECT_WORKFLOW_COMMANDS.has(id);
      if (!direct && !(await confirm(id, doc.value?.title ?? doc.value?.id ?? "Canvas"))) {
        throw new Error("Выполнение команды отменено пользователем.");
      }
    }
    const matchedChild = pickChildScope(id, args);
    if (matchedChild) return matchedChild.executeCommand<T>(id, args);
    if (!commandHost?.executeCommand) throw new Error("IDE command host is not installed");
    const editorScope = projectId() ? `editor:${projectId()}` : undefined;
    const scope =
      editorScope &&
      (!commandHost.describeCommand || commandHost.describeCommand(editorScope, id, args))
        ? editorScope
        : commandHost.describeCommand?.("workbench", id, args)
          ? "workbench"
          : editorScope;
    return commandHost.executeCommand<T>(id, args, scope ? { scope } : undefined);
  }

  return {
    exec,
    registerChildScope(scope: CommandScope, meta: CanvasChildScopeMeta = {}) {
      childScopes.set(scope, meta);
      return () => {
        childScopes.delete(scope);
      };
    },
  };
}
