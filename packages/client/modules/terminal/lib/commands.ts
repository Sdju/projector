import type { TerminalSession } from "@ai-projector/core/modules/terminal/index.ts";
import { commandArgs, type CommandScope } from "../../../common/utilities/commands.ts";
import { openExternalLink } from "../../../common/utilities/open-external-link.ts";
import type { useTerminalSearch } from "./search.ts";

export function registerTerminalCommands(
  scope: CommandScope,
  session: () => TerminalSession,
  search: ReturnType<typeof useTerminalSearch>,
): void {
  scope.registerCommand({
    id: "ide.environment.port.open",
    title: "Открыть порт окружения",
    description:
      "Открывает TCP-порт контейнера, опубликованный только на loopback хоста, как HTTP.",
    arguments: { port: "TCP-порт внутри контейнера" },
    enabled: () => session().status === "running",
    run: (value) => {
      const { port } = commandArgs(value);
      const address = session().ports?.find((item) => item.container === port);
      if (!address) throw new Error("Порт не опубликован");
      openExternalLink(address.url);
    },
  });

  scope.registerCommand({
    id: "ide.terminal.find",
    title: "Найти текст в буфере терминала",
    description:
      "Ищет текст по скроллбеку и экрану открытого терминала без записи в PTY и возвращает список совпадений с номерами строк и столбцов.",
    arguments: {
      query: "Искомая строка (пустая строка закрывает поиск)",
      caseSensitive: "Учитывать регистр (по умолчанию false)",
      limit: "Максимум совпадений (по умолчанию 500)",
    },
    run: (value) => {
      const args = commandArgs(value);
      const query = typeof args.query === "string" ? args.query : "";
      const caseSensitive =
        typeof args.caseSensitive === "boolean" ? args.caseSensitive : undefined;
      const limit = typeof args.limit === "number" ? args.limit : undefined;
      if (!query) {
        search.closeSearch();
        return { query: "", total: 0, activeIndex: -1, matches: [] };
      }
      search.open.value = true;
      return search.runSearch(query, { caseSensitive, limit });
    },
  });
}
