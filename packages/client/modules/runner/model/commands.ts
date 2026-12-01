import {
  commandArgs,
  optionalStringArg,
  useCommandScope,
} from "../../../common/utilities/commands.ts";
import type { Project } from "../../project/index.ts";
import { useRunner } from "./session.ts";

export function useProjectRunCommands(project: () => Project | undefined) {
  const commands = useCommandScope("project-run", () => ({
    surface: "project-run",
    projectId: project()?.id ?? null,
  }));
  const { scope } = commands;
  const runner = useRunner();
  const active = () => {
    const status = project()?.runtime?.status;
    return status === "running" || status === "starting";
  };
  const current = () => {
    const item = project();
    if (!item) throw new Error("Проект не открыт");
    return item;
  };
  const launchMode = (value: unknown) => {
    const mode = commandArgs(value).mode;
    if (mode === undefined || mode === "server") return "server";
    if (mode === "window") return "window";
    throw new Error("mode должен быть server или window");
  };
  scope.registerCommand({
    id: "ide.project.runtime.status",
    title: "Показать состояние запуска проекта",
    description:
      "Читает с сервера текущий статус, URL, id терминала и список зарегистрированных сценариев запуска проекта.",
    enabled: () => !!project(),
    run: () => runner.status(current().id),
  });
  scope.registerCommand({
    id: "ide.project.run.start",
    title: "Запустить сценарий проекта",
    description:
      "Запускает зарегистрированный сценарий в терминале Projector и возвращает статус запуска, id терминала и URL, если он известен. Сценарий продолжает работать после ответа агента. Одновременно работает один сценарий проекта.",
    arguments: { command: "string?: id сценария", mode: "server | window (по умолчанию server)" },
    enabled: () =>
      !active() && project()?.runtime?.status !== "stopping" && !!project()?.commands.length,
    run: (value) => {
      const command = optionalStringArg(commandArgs(value), "command");
      if (command !== undefined && !command.trim()) throw new Error("Укажите id сценария");
      return runner.start(current().id, command, launchMode(value));
    },
  });
  scope.registerCommand({
    id: "ide.project.run.stop",
    title: "Остановить проект",
    description: "Останавливает запущенный сценарий проекта и возвращает статус остановки.",
    enabled: active,
    run: () => runner.stop(current().id),
  });
  scope.registerCommand({
    id: "ide.project.run.open",
    title: "Открыть запущенный проект",
    description: "Открывает работающий проект в браузере (server) или отдельном окне (window).",
    arguments: { mode: "server | window" },
    enabled: active,
    run: (value) => runner.open(current().id, launchMode(value)),
  });
  return commands;
}
