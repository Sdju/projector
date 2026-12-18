import { commandArgs, optionalStringArg, useCommandScope } from "../../ui/commands/index.ts";
import { projectProcesses, type Project } from "../../project/index.ts";
import { useRunner } from "./session.ts";

export function useProjectRunCommands(project: () => Project | undefined) {
  const commands = useCommandScope("project-run", () => ({
    surface: "project-run",
    projectId: project()?.id ?? null,
  }));
  const { scope } = commands;
  const runner = useRunner();
  const active = () =>
    projectProcesses(project() ?? {}).some(
      (item) => item.status === "running" || item.status === "starting",
    );
  const startable = () => {
    const item = project();
    if (!item?.commands.length) return false;
    const processes = projectProcesses(item);
    return item.commands.some((command) => {
      const process = processes.find((entry) => entry.commandId === command.id);
      return (
        !process ||
        (process.status !== "running" &&
          process.status !== "starting" &&
          process.status !== "stopping")
      );
    });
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
  const optionalCommand = (value: unknown) => {
    const command = optionalStringArg(commandArgs(value), "command");
    if (command !== undefined && !command.trim()) throw new Error("Укажите id сценария");
    return command;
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
      "Запускает зарегистрированный сценарий в терминале Projector и возвращает статус запуска, id терминала и URL, если он известен. Сценарий продолжает работать после ответа агента. Несколько сценариев проекта могут работать одновременно.",
    arguments: { command: "string?: id сценария", mode: "server | window (по умолчанию server)" },
    enabled: () => startable(),
    run: (value) => {
      const command = optionalCommand(value);
      return runner.start(current().id, command, launchMode(value));
    },
  });
  scope.registerCommand({
    id: "ide.project.run.stop",
    title: "Остановить проект",
    description:
      "Останавливает запущенный сценарий проекта (или все сценарии без параметра command) и возвращает статус остановки.",
    arguments: { command: "string?: id сценария" },
    enabled: active,
    run: (value) => runner.stop(current().id, optionalCommand(value)),
  });
  scope.registerCommand({
    id: "ide.project.run.open",
    title: "Открыть запущенный проект",
    description: "Открывает работающий проект в браузере (server) или отдельном окне (window).",
    arguments: { mode: "server | window", command: "string?: id сценария" },
    enabled: active,
    run: (value) => runner.open(current().id, launchMode(value), optionalCommand(value)),
  });
  return commands;
}
