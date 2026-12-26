import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const dataKey = z
  .string()
  .regex(/^[a-zA-Z0-9_.-]{1,80}$/)
  .refine(
    (key) => !Object.hasOwn(Object.prototype, key) && key !== "prototype",
    "Недопустимое имя ключа данных",
  );
const label = z.string().trim().min(1).max(200);
const text = z.string().max(64000);
const dataRecord = z.record(dataKey, z.json());
const field = z
  .strictObject({
    name: id.refine(
      (key) => !Object.hasOwn(Object.prototype, key) && key !== "prototype",
      "Недопустимое имя поля",
    ),
    label,
    type: z.enum([
      "text",
      "textarea",
      "number",
      "slider",
      "select",
      "radio",
      "checks",
      "switch",
      "date",
      "time",
      "segmented",
    ]),
    required: z.boolean().optional(),
    initial: z.union([text, z.number(), z.boolean(), z.array(label)]).optional(),
    hint: label.optional(),
    placeholder: label.optional(),
    options: z.array(label).max(100).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
  })
  .refine(
    (f) => !["select", "radio", "checks", "segmented"].includes(f.type) || !!f.options?.length,
    "Укажите варианты выбора",
  );
const action = {
  label,
  fields: z
    .array(field)
    .max(32)
    .refine(
      (fields) => new Set(fields.map((f) => f.name)).size === fields.length,
      "Повторяется имя поля",
    )
    .optional(),
  input: z.record(z.string(), z.json()).optional(),
};
const block = z.discriminatedUnion("type", [
  z.strictObject({ id, type: z.literal("text"), text }),
  z.strictObject({
    id,
    type: z.literal("markdown"),
    text,
    images: z
      .record(z.string(), z.string().regex(/^data:image\/[a-zA-Z0-9.+-]+;base64,/))
      .optional(),
  }),
  z.strictObject({
    id,
    type: z.literal("view"),
    template: text.trim().min(1),
    script: text.optional(),
  }),
  z.strictObject({
    id,
    type: z.literal("agent"),
    ...action,
    prompt: text.trim().min(1),
    target: id,
    executor: z.union([z.strictObject({ chat: label }), z.strictObject({ role: label })]),
  }),
  z.strictObject({ id, type: z.literal("heading"), text: label }),
  z.strictObject({
    id,
    type: z.literal("group"),
    layout: z.enum(["card", "columns", "row", "stack"]),
    children: z.array(id).max(200),
    title: label.optional(),
    hint: label.optional(),
    cols: z.number().int().min(1).max(6).optional(),
  }),
  z.strictObject({
    id,
    type: z.literal("workflow"),
    workflowId: label,
    ...action,
    showAsk: z.boolean().optional(),
    showRun: z.boolean().optional(),
    showResult: z.boolean().optional(),
  }),
  z.strictObject({
    id,
    type: z.literal("stat"),
    label,
    value: z.union([label, z.number()]),
    delta: z.number().optional(),
    hint: label.optional(),
  }),
  z.strictObject({
    id,
    type: z.literal("steps"),
    items: z
      .array(z.strictObject({ title: label, text: text.optional(), done: z.boolean().optional() }))
      .max(200),
  }),
  z.strictObject({
    id,
    type: z.literal("bars"),
    items: z.array(z.strictObject({ label, value: z.number().nonnegative() })).max(200),
    unit: label.optional(),
  }),
]);
export type CanvasBlock = z.infer<typeof block>;
const blocks = z
  .array(block)
  .max(200)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Повторяется id блока",
  );
/** References are validated only on the complete document, after applying a patch. */
export function validCanvasLayout(items: CanvasBlock[]) {
  const ids = new Set(items.map((b) => b.id));
  const targets = new Set(items.filter((item) => item.type === "text").map((item) => item.id));
  if (items.some((item) => item.type === "agent" && !targets.has(item.target))) return false;
  const parent = new Map<string, string>();
  for (const item of items)
    if (item.type === "group")
      for (const child of item.children) {
        if (!ids.has(child) || parent.has(child)) return false;
        parent.set(child, item.id);
      }
  for (const id of ids) {
    let at = id;
    for (let depth = 0; parent.has(at); depth++) {
      if (depth >= 12) return false;
      at = parent.get(at)!;
    }
  }
  return true;
}
export const canvasCreate = z
  .strictObject({
    title: label,
    blocks,
    script: text.optional(),
    data: dataRecord.optional(),
  })
  .refine(
    (doc) => validCanvasLayout(doc.blocks),
    "Проверьте текстовые цели агентов, ссылки групп, циклы и глубину до 12 уровней",
  );
export const canvasPatch = z
  .strictObject({
    baseRevision: z.number().int().positive(),
    order: z.array(id).min(1).max(200).optional(),
    upsert: blocks.default([]),
    remove: z.array(id).max(200).default([]),
    script: z.union([text, z.null()]).optional(),
    setData: dataRecord.optional(),
    removeData: z.array(dataKey).max(200).default([]),
  })
  .refine(
    (p) =>
      (!!p.order ||
        p.upsert.length + p.remove.length > 0 ||
        p.script !== undefined ||
        (!!p.setData && Object.keys(p.setData).length > 0) ||
        p.removeData.length > 0) &&
      !p.upsert.some((b) => p.remove.includes(b.id)) &&
      (!p.setData || !p.removeData.some((key) => Object.hasOwn(p.setData!, key))),
    "Укажите изменения блоков, скрипта или данных без пересечений",
  );
export const canvasDataPatch = z
  .strictObject({
    baseRevision: z.number().int().positive().optional(),
    set: dataRecord.optional(),
    remove: z.array(dataKey).max(200).default([]),
  })
  .refine(
    (p) =>
      ((!!p.set && Object.keys(p.set).length > 0) || p.remove.length > 0) &&
      (!p.set || !p.remove.some((key) => Object.hasOwn(p.set!, key))),
    "Укажите изменяемые или удаляемые ключи данных без пересечений",
  );
export const canvasMetadata = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("rollback"),
    baseRevision: z.number().int().positive(),
    revision: z.number().int().positive(),
  }),
  z.strictObject({
    action: z.literal("rename"),
    title: label,
    baseRevision: z.number().int().positive(),
  }),
  z.strictObject({
    action: z.enum(["archive", "restore"]),
    baseRevision: z.number().int().positive(),
  }),
]);
export type CanvasDocument = z.infer<typeof canvasCreate> & {
  id: string;
  revision: number;
  archived?: boolean;
  runs?: Record<string, string>;
};
export type CanvasSummary = Omit<CanvasDocument, "blocks" | "runs" | "data" | "script">;
