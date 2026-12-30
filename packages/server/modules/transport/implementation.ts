import type { IncomingMessage, ServerResponse } from "node:http";
import type { ZodType } from "zod";
import { HttpError, ValidationError } from "../http/index.ts";

/** Default body limit of the built-in API; a route with larger payloads passes its own. */
export const DEFAULT_BODY_LIMIT = 16 * 1024 * 1024;

/** API responses are private state: `no-store` unless the handler chose its own policy. */
export function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (!res.hasHeader?.("Cache-Control")) res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function methodNotAllowed(res: ServerResponse, allow: readonly string[]): void {
  res.setHeader("Allow", allow.join(", "));
  json(res, 405, { error: "Метод не поддерживается" });
}

/** Abort work disconnected from its response; `dispose` also releases the close listener. */
export function createResponseAbort(res: ServerResponse): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const controller = new AbortController();
  const abort = () => {
    if (!res.writableEnded) controller.abort();
  };
  if (res.destroyed) abort();
  else res.once("close", abort);
  return {
    signal: controller.signal,
    dispose: () => {
      res.off("close", abort);
      controller.abort();
    },
  };
}

export function readRawBody(
  req: IncomingMessage,
  maxBytes = DEFAULT_BODY_LIMIT,
  tooLarge = "Тело запроса слишком большое",
): Promise<Buffer> {
  if (req.readableEnded) return Promise.resolve(Buffer.alloc(0));
  const declared = Number(req.headers?.["content-length"] ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    return Promise.reject(new HttpError(413, tooLarge));
  }
  if (typeof req.on !== "function") {
    return (async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const bytes = chunk as Buffer;
        size += bytes.length;
        if (size > maxBytes) throw new HttpError(413, tooLarge);
        chunks.push(bytes);
      }
      return Buffer.concat(chunks);
    })();
  }
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const detach = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", fail);
    };
    const fail = (error: Error) => {
      detach();
      // Drain the rest so a keep-alive connection is not left half-read after 413.
      req.resume();
      rejectBody(error);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        fail(new HttpError(413, tooLarge));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      detach();
      resolveBody(Buffer.concat(chunks));
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", fail);
  });
}

/** `undefined` for an empty body; malformed JSON is a 400, not a 500. */
export async function readJson(
  req: IncomingMessage,
  maxBytes = DEFAULT_BODY_LIMIT,
  tooLarge = "Тело запроса слишком большое",
  invalidJson = "Тело запроса не является JSON",
): Promise<unknown> {
  const raw = (await readRawBody(req, maxBytes, tooLarge)).toString("utf8").trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new HttpError(400, invalidJson);
  }
}

/** A JSON object body; an empty body is `{}`, arrays, `null` and primitives are a 400. */
export async function readBody(
  req: IncomingMessage,
  maxBytes = DEFAULT_BODY_LIMIT,
): Promise<Record<string, unknown>> {
  const value = await readJson(req, maxBytes);
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Тело запроса должно быть JSON-объектом");
  return value as Record<string, unknown>;
}

export async function readJsonSchema<T>(
  req: IncomingMessage,
  schema: ZodType<T>,
  maxBytes = DEFAULT_BODY_LIMIT,
): Promise<T> {
  return parseWith(schema, (await readJson(req, maxBytes)) ?? {});
}

export function parseWith<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const path = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  throw new ValidationError(`${path}${issue?.message ?? "Некорректное тело запроса"}`);
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
