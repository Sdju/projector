import type { Ref } from "vue";
import {
  commandArgs,
  optionalStringArg,
  type CommandScope,
} from "../../common/utilities/commands.ts";
import { fetchPluginSettings, savePluginSettings } from "./client.ts";

/** Registers `ide.plugin.settings.*` commands for reading and saving declarative plugin settings. */
export function registerPluginSettingsCommands(scope: CommandScope, selectedId: Ref<string>) {
  scope.registerCommand({
    id: "ide.plugin.settings.get",
    title: "Прочитать настройки плагина",
    description:
      "Возвращает значения настроек плагина и статус сохранённых секретов без их значений.",
    arguments: { id: "string: имя пакета плагина; без него — открытая карточка" },
    run: (value) => {
      const id = optionalStringArg(commandArgs(value), "id") ?? selectedId.value;
      if (!id) throw new Error("Укажите имя пакета плагина");
      return fetchPluginSettings(id);
    },
  });
  scope.registerCommand({
    id: "ide.plugin.settings.save",
    title: "Сохранить настройки плагина",
    description:
      "Обновляет значения настроек и секретов плагина по его схеме contributes.settings.",
    arguments: {
      id: "string: имя пакета плагина; без него — открытая карточка",
      values: "object: частичное обновление обычных настроек",
      secrets: "object: обновление или удаление (null) секретных полей",
    },
    run: (value) => {
      const args = commandArgs(value);
      const id = optionalStringArg(args, "id") ?? selectedId.value;
      if (!id) throw new Error("Укажите имя пакета плагина");
      return savePluginSettings(id, {
        values: args.values as Record<string, unknown> | undefined,
        secrets: args.secrets as Record<string, string | null> | undefined,
      });
    },
  });
}
