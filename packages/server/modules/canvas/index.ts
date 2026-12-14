import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  canvasCreate,
  validCanvasLayout,
  canvasPatch,
  canvasMetadata,
  type CanvasDocument,
} from "@ai-projector/core/modules/canvas/index.ts";
import { HttpError } from "../http/index.ts";

export function canvasStore(directory = dataDir()) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, "canvas.sqlite"));
  db.exec(
    "CREATE TABLE IF NOT EXISTS canvases(project TEXT, id TEXT, title TEXT, revision INTEGER, blocks TEXT, PRIMARY KEY(project,id))",
  );
  if (
    !db
      .prepare("PRAGMA table_info(canvases)")
      .all()
      .some((row) => row.name === "archived")
  )
    db.exec("ALTER TABLE canvases ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  if (
    !db
      .prepare("PRAGMA table_info(canvases)")
      .all()
      .some((row) => row.name === "runs")
  )
    db.exec("ALTER TABLE canvases ADD COLUMN runs TEXT NOT NULL DEFAULT '{}'");
  function read(project: string, id: string): CanvasDocument {
    const row = db
      .prepare(
        "SELECT title, revision, archived, blocks, runs FROM canvases WHERE project=? AND id=?",
      )
      .get(project, id);
    if (!row) throw new HttpError(404, "Canvas не найден");
    return {
      id,
      ...(row.runs === "{}" ? {} : { runs: JSON.parse(String(row.runs)) }),
      title: String(row.title),
      ...(row.archived ? { archived: true } : {}),
      revision: Number(row.revision),
      blocks: JSON.parse(String(row.blocks)),
    };
  }
  function encode(blocks: CanvasDocument["blocks"]) {
    const value = JSON.stringify(blocks);
    if (Buffer.byteLength(value) > 1024 * 1024) throw new HttpError(413, "Canvas больше 1 МБ");
    return value;
  }
  return {
    close: () => db.close(),
    read,
    bind(project: string, doc: CanvasDocument, blockId: string, runId: string) {
      const result = db
        .prepare(
          "UPDATE canvases SET runs=?,revision=revision+1 WHERE project=? AND id=? AND revision=? AND archived=0",
        )
        .run(JSON.stringify({ ...doc.runs, [blockId]: runId }), project, doc.id, doc.revision);
      if (!result.changes) throw new HttpError(409, "Canvas изменился");
      return read(project, doc.id);
    },
    list: (project: string) =>
      db
        .prepare(
          "SELECT id,title,revision,archived FROM canvases WHERE project=? ORDER BY rowid DESC",
        )
        .all(project)
        .map(({ archived, ...row }) => (archived ? { ...row, archived: true } : row)),
    create(project: string, input: unknown) {
      const parsed = canvasCreate.safeParse(input);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
      const doc = { ...parsed.data, id: randomUUID(), revision: 1 };
      db.prepare("INSERT INTO canvases(project,id,title,revision,blocks) VALUES(?,?,?,?,?)").run(
        project,
        doc.id,
        doc.title,
        doc.revision,
        encode(doc.blocks),
      );
      return doc;
    },
    patch(project: string, id: string, input: unknown) {
      const parsed =
        input && typeof input === "object" && "action" in input
          ? canvasMetadata.safeParse(input)
          : canvasPatch.safeParse(input);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
      const { baseRevision } = parsed.data;
      const current = read(project, id);
      const conflict = new HttpError(
        409,
        "Canvas изменился. Перечитайте документ перед обновлением.",
      );
      if (current.revision !== baseRevision) throw conflict;
      if ("action" in parsed.data) {
        const change = parsed.data;
        const archived = change.action === "archive";
        if (change.action === "rename" ? current.archived : Boolean(current.archived) === archived)
          throw new HttpError(409, "Проверьте статус документа в архиве");
        const title = change.action === "rename" ? change.title : current.title;
        const result = db
          .prepare(
            "UPDATE canvases SET title=?,archived=?,revision=revision+1 WHERE project=? AND id=? AND revision=?",
          )
          .run(title, Number(archived), project, id, baseRevision);
        if (!result.changes) throw conflict;
        return read(project, id);
      }
      if (current.archived) throw new HttpError(409, "Сначала восстановите Canvas из архива");
      const { upsert, remove, order } = parsed.data;
      const items = new Map(current.blocks.map((item) => [item.id, item]));
      for (const key of remove)
        if (!items.delete(key)) throw new HttpError(400, "Неизвестный блок " + key);
      for (const item of upsert) items.set(item.id, item);
      if (items.size > 200) throw new HttpError(400, "В Canvas допускается до 200 блоков");
      if (
        order &&
        (order.length !== items.size ||
          new Set(order).size !== items.size ||
          order.some((key) => !items.has(key)))
      )
        throw new HttpError(400, "Укажите каждый блок итогового документа ровно один раз");
      const blocks = order ? order.map((key) => items.get(key)!) : [...items.values()];
      if (!validCanvasLayout(blocks))
        throw new HttpError(
          400,
          "Проверьте текстовые цели агентов, ссылки групп, циклы и глубину до 12 уровней",
        );
      const runs = Object.fromEntries(
        Object.entries(current.runs ?? {}).filter(([key]) => {
          const next = items.get(key);
          return (
            next?.type === "workflow" &&
            current.blocks.some(
              (b) => b.id === key && b.type === "workflow" && b.workflowId === next.workflowId,
            )
          );
        }),
      );
      const result = db
        .prepare(
          "UPDATE canvases SET blocks=?,runs=?,revision=revision+1 WHERE project=? AND id=? AND revision=?",
        )
        .run(encode(blocks), JSON.stringify(runs), project, id, baseRevision);
      if (!result.changes) throw conflict;
      return read(project, id);
    },
  };
}
