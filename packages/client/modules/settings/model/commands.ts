import type { Ref } from "vue";
import { commandArgs, type useCommandScope } from "../../../common/utilities/commands.ts";
import { listSettingsSections } from "../query.ts";
import type { SettingsSection } from "../sections.ts";

export interface SettingsCommandDeps {
  commands: ReturnType<typeof useCommandScope>;
  sections: () => SettingsSection[];
  query: Ref<string>;
  select: (id: string) => void;
  focusSearch: () => void;
  closeMenu: () => void;
  toggleMenu: () => void;
}

/** Команды навигации и поиска по разделам настроек. */
export function registerSettingsCommands(deps: SettingsCommandDeps): void {
  const { commands, query } = deps;
  commands.scope.registerCommand({
    id: "ide.settings.sections.list",
    palette: false,
    title: "Список разделов настроек",
    description:
      "Возвращает id, название, группу, описание и ключевые слова разделов и вложенных страниц с собственной формой.",
    run: () => listSettingsSections(deps.sections()),
  });
  commands.scope.registerCommand({
    id: "ide.settings.section.open",
    palette: false,
    title: "Открыть раздел настроек",
    description:
      "Открывает раздел настроек по id. Сохраняет незавершённые формы других разделов в текущей странице.",
    arguments: { id: "string: идентификатор раздела настроек" },
    run: (value) => {
      const { id } = commandArgs(value);
      const known = deps
        .sections()
        .some((section) => section.id === id || section.items?.some((item) => item.id === id));
      if (typeof id !== "string" || !known) throw new Error("Неизвестный раздел настроек");
      query.value = "";
      deps.select(id);
      deps.closeMenu();
    },
  });
  commands.scope.registerCommand({
    id: "ide.settings.navigation.toggle",
    title: "Выбрать раздел настроек",
    description: "Открывает или закрывает список разделов настроек на узком экране.",
    run: () => deps.toggleMenu(),
  });
  commands.scope.registerCommand({
    id: "ide.settings.search",
    title: "Поиск настроек",
    description:
      "Фильтрует разделы по названию, описанию и параметрам; без query фокусирует поиск.",
    arguments: { query: "string: поисковый запрос, пустая строка сбрасывает фильтр" },
    run: (value) => {
      const args = commandArgs(value);
      if (args.query !== undefined && typeof args.query !== "string")
        throw new Error("query должен быть строкой");
      if (typeof args.query === "string") query.value = args.query;
      else deps.focusSearch();
    },
  });
}
