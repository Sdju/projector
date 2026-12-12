import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const label = z.string().trim().min(1).max(200);
const text = z.string().max(64000);
const block = z.discriminatedUnion("type", [
  z.strictObject({ id, type: z.literal("text"), text }),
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
const blocks = z
  .array(block)
  .max(200)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Повторяется id блока",
  );
export const canvasCreate = z.strictObject({ title: label, blocks });
export const canvasPatch = z
  .strictObject({
    baseRevision: z.number().int().positive(),
    upsert: blocks.default([]),
    remove: z.array(id).max(200).default([]),
  })
  .refine(
    (p) => p.upsert.length + p.remove.length > 0 && !p.upsert.some((b) => p.remove.includes(b.id)),
    "Нужно указать изменяемые или удаляемые блоки без пересечений",
  );
export const canvasMetadata = z.discriminatedUnion("action", [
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
};
export type CanvasSummary = Omit<CanvasDocument, "blocks">;
