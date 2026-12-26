import { commandArgs } from "../ui/commands/index.ts";
import { defineTab, singletonTab } from "../workspace-api/index.ts";
import { canvasHistory, canvasRequest, focusBlock } from "./api.ts";
export { default as CanvasTab } from "./CanvasTab.vue";

export { default as CanvasCatalog } from "./CanvasCatalog.vue";
export const catalogTab = singletonTab(
  "canvases",
  "canvas:catalog",
  "Canvas",
  "Документы проекта",
  {
    command: {
      id: "ide.canvas.catalog",
      title: "Открыть каталог Canvas",
      description: "Открывает документы и архив Canvas текущего проекта.",
    },
  },
);
export const canvasTab = defineTab<{ canvasId: string; title: string }>({
  id: "canvas",
  key: (p) => "canvas:" + p.canvasId,
  path: (p) => p.title,
  title: (p) => p.title,
  subtitle: "Canvas",
  preview: false,
  read: (p) => ({ note: "Canvas " + p.canvasId + " · ide.canvas.read" }),
});

interface Host {
  projectId: string;
  register: (
    id: string,
    title: string,
    run: (args?: unknown) => unknown,
    enabled: () => boolean,
    requires: undefined,
    meta: { description: string; arguments: Record<string, string> },
  ) => unknown;
  openTab: (kind: string, params: Record<string, unknown>) => void;
  onOpenTab?: () => void;
}

export function registerCanvasCommands(host: Host) {
  const project = host.projectId;
  const target = { canvasId: "ID документа из ide.canvas.list" };
  const blocks =
    'Вся вкладка задаётся массивом блоков с уникальным id. Корневые блоки идут в порядке массива. Никаких встроенных кнопок редактирования. Варианты: {id,type:"view",template,script?} (полноценный HTML/SVG/Canvas/Vue-шаблон со всеми виджетами Projector и необязательным локальным скриптом; в script доступны ref, reactive, computed, watch, onMounted, usePersist(key, default|defaultGetter) для персистентного data и canvas.{id,title,archived,data,run}), {id,type:"agent",label,prompt,executor:{chat} или {role},target,input?,fields?} (chat — точный ключ открытого чата из ide.agent.chats.list, role — id фоновой chat-роли, target — id существующего text-блока: его содержимое передаётся исполнителю и заменяется ответом; поля как у workflow), {id,type:"heading",text}, {id,type:"group",layout:"card"|"columns"|"row"|"stack",children:[id,...],title?,hint?,cols?} (у ребёнка один родитель, без циклов, до 12 уровней), {id,type:"workflow",workflowId,label,input?,fields?:[{name,label,type,initial?,options?,required?,min?,max?,step?,hint?,placeholder?}],showResult?,showRun?,showAsk?} (showAsk выводит вопросы ctx.ask в форме, ctx.canvas доступен на сервере, кнопка запускает workflow по клику; поля Field дополняют input), {id,type:"text",text}, {id,type:"markdown",text,images?}, {id,type:"stat",label,value,delta?,hint?}, {id,type:"steps",items:[{title,text?,done?}]}, {id,type:"bars",items:[{label,value}],unit?}';
  function add(name: string, title: string, description: string, args: Record<string, string>) {
    host.register(
      "ide.canvas." + name,
      title,
      async (value) => {
        if (name === "list") return canvasRequest<unknown[]>(project);
        const { canvasId, ...body } = commandArgs(value);
        if (
          name !== "create" &&
          (typeof canvasId !== "string" || !/^[a-f0-9-]{36}$/.test(canvasId))
        )
          throw new Error("Укажите canvasId из ide.canvas.list");
        if (name === "history") return canvasHistory(project, String(canvasId));
        const doc = await canvasRequest(
          project,
          name === "create" ? undefined : String(canvasId),
          name === "rollback" || name === "rename" || name === "archive" || name === "restore"
            ? { ...body, action: name }
            : name === "patch" || name === "create"
              ? body
              : undefined,
        );
        if (name === "open" || name === "create") {
          host.openTab("canvas", { canvasId: doc.id, title: doc.title });
          host.onOpenTab?.();
          focusBlock.value =
            typeof body.blockId === "string"
              ? { project, id: doc.id, blockId: body.blockId }
              : undefined;
        }
        return doc;
      },
      () => true,
      undefined,
      { description, arguments: args },
    );
  }
  add("list", "Список Canvas", "Возвращает id, заголовки и ревизии документов проекта.", {});
  add("create", "Создать Canvas", "Сохраняет документ проекта и открывает его во вкладке.", {
    title: "Название",
    blocks,
    script:
      "Необязательный общий скрипт документа (return { ... } виден во всех view-блоках; доступны ref, reactive, computed, watch, onMounted, usePersist, canvas)",
    data: "Необязательный объект персистентных JSON-данных документа (читается через usePersist и ctx.canvas.read().data)",
  });
  const version = { ...target, baseRevision: "Текущая ревизия документа" };
  add(
    "history",
    "История Canvas",
    "Последние 100 предыдущих версий, названия и запуски документа.",
    target,
  );
  add(
    "rollback",
    "Откатить Canvas",
    "Восстановить содержимое версии новой ревизией, сохранив текущие привязки запусков.",
    { ...version, revision: "Номер из ide.canvas.history" },
  );
  add("rename", "Переименовать Canvas", "Изменяет название документа.", {
    ...version,
    title: "Новое название",
  });
  add("archive", "В архив Canvas", "Переносит документ в архив без удаления блоков.", version);
  add("restore", "Восстановить Canvas", "Возвращает документ из архива.", version);
  add("open", "Открыть Canvas", "Открывает сохранённый документ проекта.", {
    ...target,
    blockId: "Необязательный ID действия для перехода",
  });
  add(
    "read",
    "Прочитать Canvas",
    "Читает ревизию и блоки документа даже при закрытой вкладке.",
    target,
  );
  add(
    "patch",
    "Изменить Canvas",
    "Заменяет блоки целиком по id, добавляет новые в конец, удаляет, обновляет общий script или ключи data (setData/removeData). При конфликте повторите чтение.",
    {
      ...target,
      baseRevision: "Число revision из ide.canvas.read",
      order: "Все id после изменений в нужном порядке без повторений",
      upsert: blocks,
      remove: "Массив id удаляемых блоков",
      script: "Новый общий скрипт документа или null для очистки",
      setData: "JSON-объект ключей для записи/обновления в персистентном data",
      removeData: "Массив ключей для удаления из data",
    },
  );
}
