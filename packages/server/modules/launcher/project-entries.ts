import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { stat } from "node:fs/promises";
import { os } from "@ai-projector/core/modules/os/index.ts";
import { loadProjects } from "../projects/index.ts";
import {
  isProcessActive,
  isProcessRunning,
  primaryProcess,
} from "@ai-projector/core/modules/project/index.ts";
import { listProjectSnapshots, processOutput } from "../processes/index.ts";
import { preferences } from "../preferences/index.ts";
import type {
  LaunchAction,
  LaunchDetail,
  LaunchInfo,
  LaunchItem,
} from "@ai-projector/core/modules/launcher/index.ts";
import { gitHostAdapter } from "../git-hosts/index.ts";
import { parseProjectRef, pathToUrlSegments } from "@ai-projector/core/modules/project/index.ts";
import type { Project } from "@ai-projector/core/modules/project/index.ts";

/** Mirrors the client `projectRoute`: the workspace URL of a project path. */
export function workspaceRoute(path: string): string {
  const ref = parseProjectRef(path);
  if (ref.kind !== "local") {
    const host = gitHostAdapter(ref.kind);
    if (host) return host.routeForRef(ref);
  }
  const segments = pathToUrlSegments(path).map((segment) =>
    encodeURIComponent(segment).replaceAll("%3A", ":"),
  );
  return `/projects/${segments.length ? segments.join("/") : "%2F"}`;
}

export function projectItem(project: Project): LaunchItem {
  const command = project.commands.find((c) => c.id === project.defaultCommandId);
  const processes = listProjectSnapshots(project.id);
  const active = processes.filter((item) => isProcessActive(item.status));
  const running = active.some((item) => isProcessRunning(item.status));
  const primary = primaryProcess(processes);
  const state = primary?.status ?? "idle";
  const defaultProcess = processes.find((item) => item.commandId === command?.id);
  const defaultRunning = !!defaultProcess && isProcessActive(defaultProcess.status);
  const statusState = running
    ? "running"
    : active.some((item) => item.status === "starting")
      ? "starting"
      : active.length
        ? "stopping"
        : state === "error"
          ? "error"
          : undefined;
  return {
    id: `project:${project.id}`,
    name: project.name,
    kind: "project",
    description: `проект · ${
      running
        ? active.length > 1
          ? `работает ${active.length} сценария`
          : "работает"
        : active.length
          ? "останавливается"
          : state === "error"
            ? "ошибка запуска"
            : (command?.name ?? "без команды")
    }`,
    route: workspaceRoute(project.path),
    status:
      statusState === "running"
        ? { state: statusState, label: "работает" }
        : statusState === "starting"
          ? { state: statusState, label: "запускается" }
          : statusState === "stopping"
            ? { state: statusState, label: "останавливается" }
            : statusState === "error"
              ? { state: statusState, label: "ошибка запуска" }
              : undefined,
    keywords: project.path,
    icon: `/api/projects/${encodeURIComponent(project.id)}/icon`,
    actions: [
      { id: "open", title: "Открыть" },
      ...(command
        ? [
            {
              id: "run" as const,
              title: defaultRunning ? "Открыть запущенный" : `Запустить ${command.name}`,
            },
          ]
        : []),
      ...(active.length ? [{ id: "stop" as const, title: "Остановить" }] : []),
    ],
  };
}

const STATE_LABELS: Record<LaunchInfo["state"], string> = {
  idle: "остановлен",
  starting: "запускается",
  running: "работает",
  stopping: "останавливается",
  error: "ошибка запуска",
};
export const tildePath = (path: string) => {
  const home = os.homeDirectory();
  if (path === home) return "~";
  const rel = relative(home, path);
  // Windows paths use backslashes, but the shown form is always `~/…`.
  return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
    ? `~/${rel.split(sep).join("/")}`
    : path;
};

async function favoriteAction(id: string): Promise<LaunchAction> {
  const favorite = (await preferences()).favorites.includes(id);
  return { id: "favorite", title: favorite ? "Убрать из избранного" : "Добавить в избранное" };
}

async function favoriteFolder(path: string) {
  return (await preferences()).directories.includes(dirname(path));
}

async function pathExists(path: string) {
  return stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

export async function launchDetail(id: string): Promise<LaunchDetail> {
  if (id.startsWith("path:")) {
    const path = id.slice(5);
    return {
      actions: [{ id: "open", title: "Открыть" }],
      info: { path: tildePath(path), state: "idle", stateLabel: "на диске" },
    };
  }
  if (id.startsWith("potential:")) {
    const path = id.slice(10);
    return {
      actions: [{ id: "open", title: "Открыть" }],
      info: { path: tildePath(path), state: "idle", stateLabel: "на диске" },
    };
  }
  if (id.startsWith("new:")) {
    const [folder = "", rel = ""] = id.slice(4).split("\n");
    const path = join(folder, ...rel.split("/").filter(Boolean));
    if (await pathExists(path))
      return {
        actions: [{ id: "open", title: "Открыть" }],
        info: { path: tildePath(path), state: "idle", stateLabel: "на диске" },
      };
    return { actions: [{ id: "create", title: "Создать проект" }] };
  }
  if (!id.startsWith("project:")) {
    if (id.startsWith("gh:")) return { actions: [{ id: "open", title: "Открыть репозиторий" }] };
    if (id.startsWith("gl:"))
      return {
        actions: [
          { id: "open", title: "Открыть проект GitLab" },
          { id: "import", title: "Клонировать и открыть" },
        ],
      };
    return { actions: [{ id: "launch", title: "Запустить" }, await favoriteAction(id)] };
  }
  const project = (await loadProjects()).find((p) => `project:${p.id}` === id);
  if (!project) throw new Error("Проект не найден");
  const processes = listProjectSnapshots(project.id);
  const active = processes.filter((item) => isProcessActive(item.status));
  const running = active.some((item) => isProcessRunning(item.status));
  const primary = primaryProcess(processes);
  const state = running
    ? active.some((item) => item.status === "running")
      ? "running"
      : "starting"
    : active.length
      ? "stopping"
      : (primary?.status ?? "idle");
  const commands = [
    ...project.commands.filter((command) => command.id === project.defaultCommandId),
    ...project.commands.filter((command) => command.id !== project.defaultCommandId),
  ];
  const actions: LaunchAction[] = [{ id: "open", title: "Открыть воркспейс" }];
  const available = active.filter((item) => isProcessRunning(item.status));
  const urlProcess = available.find((item) => item.url) ?? primaryProcess(available);
  if (urlProcess) {
    const arg = urlProcess.commandId ?? undefined;
    actions.push(
      { id: "browser", title: "Открыть в браузере", arg },
      { id: "window", title: "Открыть в окне", arg },
      ...active.map((item): LaunchAction => ({
        id: "stop",
        title: active.length === 1 ? "Остановить" : `Остановить ${item.commandName ?? "сценарий"}`,
        ...(item.commandId ? { arg: item.commandId } : {}),
      })),
    );
  }
  actions.push(
    ...commands.map((command): LaunchAction => {
      const process = processes.find((item) => item.commandId === command.id);
      const started = !!process && isProcessActive(process.status);
      return {
        id: "run",
        title: started ? `Открыть ${command.name}` : `Запустить ${command.name}`,
        arg: command.id,
      };
    }),
  );
  if (!active.length && commands[0])
    actions.push({
      id: "window",
      title: `Запустить ${commands[0].name} в окне`,
      arg: commands[0].id,
    });
  const parent = dirname(project.path);
  actions.push({
    id: "folder",
    title: `${(await favoriteFolder(project.path)) ? "Убрать из избранных папок" : "Добавить в избранные папки"}: ${tildePath(parent)}`,
  });
  actions.push(await favoriteAction(id));
  const commandNames = active
    .map((item) => item.commandName)
    .filter((name): name is string => !!name);
  const info: LaunchInfo = {
    path: tildePath(project.path),
    state,
    stateLabel: STATE_LABELS[state],
    command: (active.length ? commandNames.join(", ") : primary?.commandName) || undefined,
    url: urlProcess ? (urlProcess.url ?? project.url) || undefined : undefined,
    docker: project.environment
      ? `Docker · ${project.environment.image} · сеть: ${project.environment.network}`
      : undefined,
  };
  const detail: LaunchDetail = { actions, info };
  const failure = [...processes].reverse().find((item) => item.status === "error");
  if (failure)
    detail.failure = {
      command: failure.commandName ?? "команда",
      exitCode: failure.exitCode,
      output: processOutput(project.id, failure.commandId ?? undefined) ?? "",
    };
  return detail;
}
