import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  canvasCreate,
  canvasDataPatch,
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
  const columns = new Set(
    db
      .prepare("PRAGMA table_info(canvases)")
      .all()
      .map((row) => String(row.name)),
  );
  if (!columns.has("archived"))
    db.exec("ALTER TABLE canvases ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  if (!columns.has("runs"))
    db.exec("ALTER TABLE canvases ADD COLUMN runs TEXT NOT NULL DEFAULT '{}'");
  if (!columns.has("script"))
    db.exec("ALTER TABLE canvases ADD COLUMN script TEXT NOT NULL DEFAULT ''");
  if (!columns.has("data"))
    db.exec("ALTER TABLE canvases ADD COLUMN data TEXT NOT NULL DEFAULT '{}'");
  // Revision of the last change to anything but data: writes to data alone do not conflict with it.
  if (!columns.has("structure")) {
    db.exec("ALTER TABLE canvases ADD COLUMN structure INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE canvases SET structure=revision");
  }
  // Capture the exact pre-image atomically, including changes made by workflow connections.
  db.exec(`
    CREATE TABLE IF NOT EXISTS canvas_history(
      project TEXT, id TEXT, revision INTEGER, title TEXT, blocks TEXT, script TEXT, data TEXT, runs TEXT,
      PRIMARY KEY(project,id,revision)
    );
    CREATE TRIGGER IF NOT EXISTS canvas_snapshot BEFORE UPDATE OF revision ON canvases BEGIN
      INSERT INTO canvas_history VALUES(OLD.project, OLD.id, OLD.revision, OLD.title, OLD.blocks, OLD.script, OLD.data, OLD.runs);
      DELETE FROM canvas_history WHERE project=OLD.project AND id=OLD.id AND revision <= OLD.revision-100;
    END;
  `);
  /** A base revision is current while only data changed after it. */
  function fresh(project: string, id: string, baseRevision: number | undefined) {
    const row = db
      .prepare("SELECT revision, structure FROM canvases WHERE project=? AND id=?")
      .get(project, id);
    return (
      !!row &&
      typeof baseRevision === "number" &&
      baseRevision >= Number(row.structure) &&
      baseRevision <= Number(row.revision)
    );
  }
  function read(project: string, id: string): CanvasDocument {
    const row = db
      .prepare(
        "SELECT title, revision, archived, blocks, runs, script, data FROM canvases WHERE project=? AND id=?",
      )
      .get(project, id);
    if (!row) throw new HttpError(404, "Canvas не найден");
    const rawScript = String(row.script ?? "");
    const rawData = String(row.data ?? "{}");
    return {
      id,
      ...(row.runs === "{}" ? {} : { runs: JSON.parse(String(row.runs)) }),
      title: String(row.title),
      ...(row.archived ? { archived: true } : {}),
      revision: Number(row.revision),
      blocks: JSON.parse(String(row.blocks)),
      ...(rawScript ? { script: rawScript } : {}),
      ...(rawData && rawData !== "{}" ? { data: JSON.parse(rawData) } : {}),
    };
  }
  function encodeState(
    blocks: CanvasDocument["blocks"],
    script: string,
    data: Record<string, unknown>,
  ) {
    const blocksJson = JSON.stringify(blocks);
    const dataJson = JSON.stringify(data);
    const total =
      Buffer.byteLength(blocksJson) + Buffer.byteLength(script) + Buffer.byteLength(dataJson);
    if (total > 1024 * 1024) throw new HttpError(413, "Canvas больше 1 МБ");
    return { blocksJson, dataJson };
  }
  return {
    close: () => db.close(),
    read,
    fresh,
    history(project: string, id: string) {
      read(project, id);
      return db
        .prepare(
          "SELECT revision,title,runs FROM canvas_history WHERE project=? AND id=? ORDER BY revision DESC",
        )
        .all(project, id)
        .map((row) => ({
          revision: Number(row.revision),
          title: String(row.title),
          runs: JSON.parse(String(row.runs)),
        }));
    },
    bind(project: string, doc: CanvasDocument, blockId: string, runId: string) {
      const result = db
        .prepare(
          "UPDATE canvases SET runs=?,revision=revision+1,structure=revision+1 WHERE project=? AND id=? AND revision=? AND archived=0",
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
    create(project: string, input: unknown, runs: Record<string, string> = {}) {
      const parsed = canvasCreate.safeParse(input);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
      const script = parsed.data.script ?? "";
      const data = parsed.data.data ?? {};
      const { blocksJson, dataJson } = encodeState(parsed.data.blocks, script, data);
      const id = randomUUID();
      db.prepare(
        "INSERT INTO canvases(project,id,title,revision,structure,blocks,script,data,runs) VALUES(?,?,?,1,1,?,?,?,?)",
      ).run(project, id, parsed.data.title, blocksJson, script, dataJson, JSON.stringify(runs));
      return read(project, id);
    },
    patchData(project: string, id: string, input: unknown) {
      const parsed = canvasDataPatch.safeParse(input);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
      const current = read(project, id);
      if (current.archived) throw new HttpError(409, "Сначала восстановите Canvas из архива");
      const { baseRevision } = parsed.data;
      if (baseRevision !== undefined && !fresh(project, id, baseRevision))
        throw new HttpError(409, "Canvas изменился. Проверьте восстановленные значения.");
      const nextData: Record<string, unknown> = { ...current.data };
      for (const key of parsed.data.remove) delete nextData[key];
      if (parsed.data.set) {
        for (const [key, value] of Object.entries(parsed.data.set)) nextData[key] = value;
      }
      const { dataJson } = encodeState(current.blocks, current.script ?? "", nextData);
      const result = db
        .prepare(
          "UPDATE canvases SET data=?,revision=revision+1 WHERE project=? AND id=? AND revision=? AND archived=0",
        )
        .run(dataJson, project, id, current.revision);
      if (!result.changes) throw new HttpError(409, "Canvas изменился");
      return read(project, id);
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
      if (!fresh(project, id, baseRevision)) throw conflict;
      if ("action" in parsed.data) {
        const change = parsed.data;
        if (change.action === "rollback") {
          if (current.archived || current.revision !== baseRevision) throw conflict;
          const snapshot = db
            .prepare(
              "SELECT title,blocks,script,data FROM canvas_history WHERE project=? AND id=? AND revision=?",
            )
            .get(project, id, change.revision);
          if (!snapshot) throw new HttpError(404, "Версия Canvas не найдена");
          // A rollback must never reassign ownership of a question or a worktree.
          const blocks: CanvasDocument["blocks"] = JSON.parse(String(snapshot.blocks));
          for (const key of Object.keys(current.runs ?? {})) {
            const action = current.blocks.find((b) => b.id === key);
            if (
              action?.type !== "workflow" ||
              !blocks.some(
                (b) =>
                  b.id === key &&
                  b.type === "workflow" &&
                  b.workflowId === action.workflowId &&
                  b.showAsk === action.showAsk,
              )
            )
              throw new HttpError(409, "Версия несовместима с привязанным запуском");
          }
          const result = db
            .prepare(
              "UPDATE canvases SET title=?,blocks=?,script=?,data=?,revision=revision+1,structure=revision+1 WHERE project=? AND id=? AND revision=?",
            )
            .run(
              snapshot.title,
              snapshot.blocks,
              snapshot.script,
              snapshot.data,
              project,
              id,
              baseRevision,
            );
          if (!result.changes) throw conflict;
          return read(project, id);
        }
        const archived = change.action === "archive";
        if (change.action === "rename" ? current.archived : Boolean(current.archived) === archived)
          throw new HttpError(409, "Проверьте статус документа в архиве");
        const title = change.action === "rename" ? change.title : current.title;
        const result = db
          .prepare(
            "UPDATE canvases SET title=?,archived=?,revision=revision+1,structure=revision+1 WHERE project=? AND id=? AND revision=?",
          )
          .run(title, Number(archived), project, id, current.revision);
        if (!result.changes) throw conflict;
        return read(project, id);
      }
      if (current.archived) throw new HttpError(409, "Сначала восстановите Canvas из архива");
      const { upsert, remove, order, script, setData, removeData } = parsed.data;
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
      const nextScript =
        script === undefined ? (current.script ?? "") : script === null ? "" : script;
      const nextData: Record<string, unknown> = { ...current.data };
      for (const key of removeData) delete nextData[key];
      if (setData) {
        for (const [key, value] of Object.entries(setData)) nextData[key] = value;
      }
      const { blocksJson, dataJson } = encodeState(blocks, nextScript, nextData);
      const result = db
        .prepare(
          "UPDATE canvases SET blocks=?,runs=?,script=?,data=?,revision=revision+1,structure=revision+1 WHERE project=? AND id=? AND revision=?",
        )
        .run(blocksJson, JSON.stringify(runs), nextScript, dataJson, project, id, current.revision);
      if (!result.changes) throw conflict;
      return read(project, id);
    },
  };
}
