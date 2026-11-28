import type { Ref } from "vue";
import {
  commandArgs,
  optionalStringArg,
  type useCommandScope,
} from "../../common/utilities/commands.ts";
import type { usePluginMarketplace } from "./marketplace.ts";

export function registerPluginSourceCommands(input: {
  scope: ReturnType<typeof useCommandScope>["scope"];
  marketplace: ReturnType<typeof usePluginMarketplace>;
  installSource: Ref<string>;
  busy: Ref<boolean>;
  install: (source: string, build?: boolean) => Promise<unknown>;
}): void {
  const { scope, marketplace, installSource, busy } = input;
  scope.registerCommand({
    id: "ide.plugins.search",
    title: "Найти плагины в npm",
    description:
      "Ищет пользовательские пакеты по keyword projector-plugin и официальные пакеты в scope @ai-projector.",
    arguments: { query: "string: необязательный поисковый запрос; без него — поле каталога" },
    enabled: () => !marketplace.busy.value,
    run: (value) =>
      marketplace.search(optionalStringArg(commandArgs(value), "query") ?? marketplace.query.value),
  });
  scope.registerCommand({
    id: "ide.plugins.install.source",
    title: "Установить плагин из npm или Git",
    description:
      "Загружает готовый пакет из npm или Git без install/build-скриптов, проверяет его и ждёт доверия для исполняемого кода.",
    arguments: {
      source:
        "string: pkg@version, github:owner/repo#ref:optional/path или HTTPS/SSH URL; без него — поле экрана",
    },
    enabled: () => !busy.value,
    run: (value) =>
      input.install(optionalStringArg(commandArgs(value), "source") ?? installSource.value),
  });
  scope.registerCommand({
    id: "ide.plugins.install.source.build",
    title: "Загрузить, собрать и включить плагин",
    description:
      "Ставит зависимости исходников без lifecycle-скриптов, выполняет projector.build и включает результат с доверием. Выполняет код автора.",
    arguments: { source: "string: npm/Git specifier; без него — поле экрана" },
    enabled: () => !busy.value,
    run: (value) =>
      input.install(optionalStringArg(commandArgs(value), "source") ?? installSource.value, true),
  });
}
