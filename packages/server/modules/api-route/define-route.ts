import type { output, ZodType } from "zod";
import { accessAllowed } from "../access/index.ts";
import { HttpError, NotFoundError } from "../http/index.ts";
import { findProject } from "../projects/index.ts";
import {
  asString,
  json,
  readJsonSchema,
  readBody,
  type RouteContext,
  type RouteDefinition,
} from "../transport/index.ts";

export type Project = NonNullable<Awaited<ReturnType<typeof findProject>>>;

/** `read` and `write` are `accessAllowed` without and with a required `Origin`. */
export type RouteAccess = "public" | "read" | "write";

/**
 * `param` takes the decoded `:id`; `input` takes `projectId` from the query or the JSON body;
 * `optional-input` is the same, but a request without `projectId` gets `undefined`.
 */
export type ProjectMode = false | "param" | "input" | "optional-input";

type BodySpec = ZodType | true | undefined;

type BodyOf<B extends BodySpec> = B extends ZodType
  ? output<B>
  : B extends true
    ? Record<string, unknown>
    : undefined;

type ProjectOf<M extends ProjectMode> = M extends "param" | "input"
  ? Project
  : M extends "optional-input"
    ? Project | undefined
    : undefined;

export interface ApiRouteContext<
  B extends BodySpec = undefined,
  M extends ProjectMode = false,
> extends RouteContext {
  body: BodyOf<B>;
  project: ProjectOf<M>;
}

export interface ApiRouteSpec<B extends BodySpec = undefined, M extends ProjectMode = false> {
  method: RouteDefinition["method"];
  path: string;
  /** Checked before the project lookup and before the body is read; `public` by default. */
  access?: RouteAccess;
  /** The `403` message. */
  denied?: string;
  project?: M;
  /** A Zod schema, or `true` for any JSON object. */
  body?: B;
  bodyLimit?: number;
  /** A returned value other than `undefined` is sent with this status as JSON. */
  status?: number;
  handler: (context: ApiRouteContext<B, M>) => unknown;
}

const DENIED = "Доступно только со страницы Projector";

export async function requireProject(id: string): Promise<Project> {
  const project = id ? await findProject(id) : undefined;
  if (!project) throw new NotFoundError("Проект не найден");
  return project;
}

function decodeParams(params: Record<string, string>): Record<string, string> {
  const decoded: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    try {
      decoded[key] = decodeURIComponent(value);
    } catch {
      throw new HttpError(400, "Некорректный адрес запроса");
    }
  }
  return decoded;
}

function projectIdOf(context: RouteContext, body: unknown): string {
  const query = context.url.searchParams.get("projectId");
  if (query !== null) return query.trim();
  return body && typeof body === "object" && !Array.isArray(body)
    ? asString((body as Record<string, unknown>).projectId)
    : "";
}

/**
 * One endpoint with the shared order of checks: access, project from `:id`, body, project from
 * the input, handler. Params are URI-decoded once here; a missing project is always `404`.
 */
export function defineRoute<B extends BodySpec = undefined, M extends ProjectMode = false>(
  spec: ApiRouteSpec<B, M>,
): RouteDefinition {
  return {
    method: spec.method,
    path: spec.path,
    handler: async (raw) => {
      const access = spec.access ?? "public";
      if (access !== "public" && !accessAllowed(raw.req, access === "write"))
        throw new HttpError(403, spec.denied ?? DENIED);
      const params = decodeParams(raw.params ?? {});
      let project: Project | undefined;
      if (spec.project === "param") project = await requireProject(params.id ?? "");
      let body: unknown;
      if (spec.body === true) body = await readBody(raw.req, spec.bodyLimit);
      else if (spec.body) body = await readJsonSchema(raw.req, spec.body, spec.bodyLimit);
      if (spec.project === "input" || spec.project === "optional-input") {
        const id = projectIdOf(raw, body);
        if (id) project = await requireProject(id);
        else if (spec.project === "input") throw new HttpError(400, "Укажите projectId");
      }
      // The prototype keeps the lazy `signal` getter of the dispatcher context.
      const own = (value: unknown) => ({ value, enumerable: true, writable: true });
      const context = Object.create(raw, {
        params: own(params),
        body: own(body),
        project: own(project),
      }) as ApiRouteContext<B, M>;
      const result = await spec.handler(context);
      if (result !== undefined && !raw.res.writableEnded) json(raw.res, spec.status ?? 200, result);
    },
  };
}

/** Shared defaults of one route file, such as its access policy and `403` message. */
export function createRouteBuilder(
  defaults: Partial<Pick<ApiRouteSpec, "access" | "denied" | "bodyLimit">> = {},
) {
  return <B extends BodySpec = undefined, M extends ProjectMode = false>(
    spec: ApiRouteSpec<B, M>,
  ): RouteDefinition => defineRoute({ ...defaults, ...spec });
}
