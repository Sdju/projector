import {
  getCurrentInstance,
  inject,
  onBeforeUnmount,
  provide,
  unref,
  type InjectionKey,
} from "vue";
import {
  pluginCommandPrefix,
  pluginHttpUrl,
  projectPluginId,
} from "@ai-projector/core/modules/plugins/index.ts";
import { commandHostKey } from "../../common/utilities/commands.ts";
import { deviceBase, deviceUrl } from "../../common/utilities/device-url.ts";
import { formatWidgetReply, widgetReplyKey } from "./bridge.ts";
import { widgetProjectKey } from "./scope.ts";

export interface WidgetChatMeta {
  readonly chatId?: string;
  readonly agentId?: string;
  readonly projectId?: string;
}

export const widgetChatKey: InjectionKey<WidgetChatMeta> = Symbol("agent-widget-chat");

/** Provides chat metadata to all widgets mounted inside an agent chat or task view. */
export function provideWidgetChat(meta: WidgetChatMeta): void {
  provide(widgetChatKey, meta);
}

export interface WidgetPluginTargetOptions {
  /** Defaults to `"project"` when `projectId` is present, otherwise `"global"`. */
  scope?: "project" | "global";
}

export interface WidgetApi {
  readonly projectId: string;
  readonly device: string;
  readonly signal: AbortSignal;
  readonly chat: {
    readonly chatId?: string;
    readonly agentId?: string;
    reply(data: unknown, summary?: string): void;
  };
  readonly commands: {
    run<T = unknown>(id: string, args?: unknown): Promise<T>;
  };
  readonly workspace: {
    openFile(path: string, options?: { line?: number; column?: number }): Promise<unknown>;
  };
  readonly plugins: {
    httpUrl(packageName: string, path: string, options?: WidgetPluginTargetOptions): string;
    runCommand<T = unknown>(
      packageName: string,
      command: string,
      args?: unknown,
      options?: WidgetPluginTargetOptions,
    ): Promise<T>;
  };
}

export interface UseWidgetApiOptions {
  projectId?: string;
}

/**
 * Returns the host API available to trusted widgets (project widgets and built-in Vue widgets).
 * Reads provided chat/project/command contexts internally so callers do not touch injection keys.
 */
export function useWidgetApi(options: UseWidgetApiOptions = {}): WidgetApi {
  const hasInstance = getCurrentInstance() !== null;
  const injectedProject = hasInstance ? inject(widgetProjectKey, undefined) : undefined;
  const injectedChat = hasInstance ? inject(widgetChatKey, undefined) : undefined;
  const injectedReply = hasInstance ? inject(widgetReplyKey, undefined) : undefined;
  const commandHost = hasInstance ? inject(commandHostKey, undefined) : undefined;

  const projectId = (
    options.projectId ??
    unref(injectedProject) ??
    injectedChat?.projectId ??
    ""
  ).trim();
  const controller = new AbortController();

  if (hasInstance) {
    onBeforeUnmount(() => {
      controller.abort();
    });
  }

  const runCommand = async <T = unknown>(id: string, args?: unknown): Promise<T> => {
    if (!commandHost?.executeCommand) throw new Error("IDE command host is not installed");
    const editorScope = projectId ? `editor:${projectId}` : undefined;
    const scope =
      editorScope &&
      (!commandHost.describeCommand || commandHost.describeCommand(editorScope, id, args))
        ? editorScope
        : commandHost.describeCommand?.("workbench", id, args)
          ? "workbench"
          : editorScope;
    return commandHost.executeCommand<T>(id, args, {
      ...(scope ? { scope } : {}),
      signal: controller.signal,
    });
  };

  const pluginTargetId = (packageName: string, target?: WidgetPluginTargetOptions): string => {
    const kind = target?.scope ?? (projectId ? "project" : "global");
    if (kind === "project") {
      if (!projectId) throw new Error("Проектный плагин требует открытый проект");
      return projectPluginId(projectId, packageName);
    }
    return packageName;
  };

  return {
    projectId,
    device: deviceBase().split("/")[2] ?? "",
    signal: controller.signal,
    chat: {
      chatId: injectedChat?.chatId,
      agentId: injectedChat?.agentId,
      reply(data, summary) {
        if (!injectedReply) throw new Error("Ответ чата недоступен вне ленты сообщений");
        injectedReply(formatWidgetReply(data, summary), data, summary);
      },
    },
    commands: {
      run: runCommand,
    },
    workspace: {
      openFile: (path, fileOptions) => runCommand("ide.editor.path.open", { path, ...fileOptions }),
    },
    plugins: {
      httpUrl: (packageName, path, target) =>
        deviceUrl(pluginHttpUrl(pluginTargetId(packageName, target), path)),
      runCommand: (packageName, command, args, target) =>
        runCommand(pluginCommandPrefix(pluginTargetId(packageName, target)) + command, args),
    },
  };
}
