import { commandArgs } from "../../common/utilities/commands.ts";
import { defineTab } from "../workspace-api/index.ts";
import { canvasRequest } from "./api.ts";
export { default as CanvasTab } from "./CanvasTab.vue";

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
    'Массив блоков с уникальным id. Варианты: {id,type:"text",text}, {id,type:"stat",label,value,delta?,hint?}, {id,type:"steps",items:[{title,text?,done?}]}, {id,type:"bars",items:[{label,value}],unit?}';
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
        const doc = await canvasRequest(
          project,
          name === "create" ? undefined : String(canvasId),
          name === "patch" || name === "create" ? body : undefined,
        );
        if (name === "open" || name === "create") {
          host.openTab("canvas", { canvasId: doc.id, title: doc.title });
          host.onOpenTab?.();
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
  });
  add("open", "Открыть Canvas", "Открывает сохранённый документ проекта.", target);
  add(
    "read",
    "Прочитать Canvas",
    "Читает ревизию и блоки документа даже при закрытой вкладке.",
    target,
  );
  add(
    "patch",
    "Изменить Canvas",
    "Заменяет блоки целиком по id, добавляет новые в конец или удаляет. Укажите upsert и/или remove. При конфликте повторите чтение.",
    {
      ...target,
      baseRevision: "Число revision из ide.canvas.read",
      upsert: blocks,
      remove: "Массив id удаляемых блоков",
    },
  );
}
