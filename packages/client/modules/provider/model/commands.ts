import type { ProviderKindInfo } from "./types.ts";

export interface ProviderCommandState {
  selected: () => { id: string; url: string } | undefined;
  kindOptions: () => ProviderKindInfo[];
  hasBalance: () => boolean;
  hasUsage: () => boolean;
  providerUsageBusy: () => boolean;
  selectTab: (tab: "models" | "connection" | "account") => void;
  add: (kind: string) => string;
  fetchModels: (id: string) => Promise<void> | void;
  registerModel: (providerId: string, model: string, alias: string) => void;
  patchProvider: (id: string, patch: { enabled: boolean }) => void;
  loadBalance: (id: string) => Promise<void> | void;
  loadUsage: (id: string) => Promise<void> | void;
}

export function registerProviderCommands(
  scope: {
    registerCommand: (command: {
      id: string;
      title: string;
      description: string;
      arguments?: Record<string, string>;
      enabled?: () => boolean;
      run: (value?: unknown) => unknown;
    }) => unknown;
  },
  commandArgs: (value: unknown) => Record<string, unknown>,
  defaultKind: string,
  state: ProviderCommandState,
): void {
  scope.registerCommand({
    id: "ide.providers.add",
    title: "Добавить провайдера",
    description:
      "Добавляет провайдера из пресета выбранного вида: встроенного или объявленного включённым плагином. Подставляет имя, адрес и модель; ключ вводится в форме, затем «сохранить».",
    arguments: { kind: "вид провайдера из списка доступных" },
    run: (value) => {
      const raw = commandArgs(value).kind;
      const kind = typeof raw === "string" ? raw : defaultKind;
      if (!state.kindOptions().some((item) => item.kind === kind))
        throw new Error("Неизвестный тип провайдера");
      return state.add(kind);
    },
  });
  scope.registerCommand({
    id: "ide.providers.tab.select",
    title: "Переключить вкладку настроек провайдера",
    description: "Открывает нужную вкладку карточки провайдера: models, connection или account.",
    arguments: { tab: "models | connection | account" },
    enabled: () => Boolean(state.selected()),
    run: (value) => {
      const tab = commandArgs(value).tab;
      if (tab === "models" || tab === "connection" || tab === "account") state.selectTab(tab);
    },
  });
  scope.registerCommand({
    id: "ide.providers.models.refresh",
    title: "Загрузить список моделей провайдера",
    description:
      "Запрашивает у выбранного провайдера список моделей (GET /models по схеме OpenAI) и показывает их в карточке вместе с паспортом: окно контекста, тариф, возможности и описание. Модели регистрируются командой ide.providers.models.register.",
    enabled: () => Boolean(state.selected()?.url),
    run: async () => {
      const selected = state.selected();
      if (selected) await state.fetchModels(selected.id);
    },
  });
  scope.registerCommand({
    id: "ide.providers.models.register",
    title: "Зарегистрировать модель провайдера",
    description:
      "Добавляет модель выбранного провайдера: model — id у провайдера, alias — имя, под которым её увидят агент и шлюз (по умолчанию тот же id). Если модель есть в паспорте провайдера, окно контекста и цена за 1 млн токенов заполняются сразу. Затем «сохранить».",
    arguments: { model: "id модели у провайдера", alias: "имя (необязательно)" },
    enabled: () => Boolean(state.selected()),
    run: (value) => {
      const { model, alias } = commandArgs(value);
      const selected = state.selected();
      if (!selected || typeof model !== "string" || !model.trim()) throw new Error("Укажите model");
      state.registerModel(selected.id, model, typeof alias === "string" ? alias : "");
    },
  });
  scope.registerCommand({
    id: "ide.providers.enabled.set",
    title: "Включить или выключить провайдера",
    description:
      "Включённый провайдер предлагает свои зарегистрированные модели агенту и шлюзу; включённых может быть сколько угодно. enabled: true | false. Затем «сохранить».",
    arguments: { enabled: "true | false" },
    enabled: () => Boolean(state.selected()),
    run: (value) => {
      const selected = state.selected();
      if (selected)
        state.patchProvider(selected.id, {
          enabled: String(commandArgs(value).enabled) !== "false",
        });
    },
  });
  scope.registerCommand({
    id: "ide.providers.balance.refresh",
    title: "Обновить баланс провайдера",
    description:
      "Запрашивает баланс выбранного провайдера, если для его вида зарегистрирован читатель.",
    enabled: () => state.hasBalance(),
    run: async () => {
      const selected = state.selected();
      if (selected) await state.loadBalance(selected.id);
    },
  });
  scope.registerCommand({
    id: "ide.providers.usage.refresh",
    title: "Проверить расход провайдера",
    description:
      "Запрашивает расход и квоты выбранного провайдера, если для его вида зарегистрирован читатель. Это не остаток кошелька: читатель возвращает только то, что отдаёт провайдер.",
    enabled: () => state.hasUsage() && !state.providerUsageBusy(),
    run: async () => {
      const selected = state.selected();
      if (selected) await state.loadUsage(selected.id);
    },
  });
}
