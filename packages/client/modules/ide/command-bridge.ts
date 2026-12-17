import {
  agentCommandHandler,
  commandIsSafe,
  type AgentCommandCall,
  type createCommandService,
} from "@ai-projector/core/modules/ide/index.ts";
import { chooseDialog, type DialogDetail } from "../../common/utilities/dialog.ts";
import { pageClientId } from "../../common/utilities/page-client.ts";
import { discardResponseBody } from "../../common/utilities/response-body.ts";

interface IdeCommandEvent {
  id: string;
  session: string;
  projectId: string;
  approved?: boolean;
  request: AgentCommandCall;
  owner?: string;
  fallbackAt: number;
  expiresAt: number;
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const aborted = () => {
  const error = new Error("Запрос IDE истёк");
  error.name = "AbortError";
  return error;
};

/** Waits for another page's grace period, but wakes up when the request is cancelled. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    let timer: ReturnType<typeof setTimeout>;
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Stops waiting when the deadline passes; the command itself also gets the signal. */
function untilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(aborted());
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksMonospace(value: string): boolean {
  return value.length > 0 && (!value.includes(" ") || /[\\/]/.test(value));
}

/** Converts arbitrary command arguments into structured rows (or fallback JSON) for the approval dialog. */
export function formatCommandArgs(
  args: unknown,
  argDocs?: Record<string, string>,
): { details: DialogDetail[]; code?: string } {
  if (args === undefined || args === null) return { details: [] };
  if (!isPlainObject(args)) {
    return { details: [], code: JSON.stringify(args, null, 2) };
  }
  const details: DialogDetail[] = [];
  for (const [key, val] of Object.entries(args)) {
    if (val === undefined) continue;
    const hint = argDocs?.[key]?.trim() || undefined;
    if (typeof val === "string") {
      if (val.includes("\n") || val.length > 140) {
        details.push({ label: key, hint, value: val, multiline: true });
      } else {
        details.push({ label: key, hint, value: val || '""', mono: looksMonospace(val) });
      }
    } else if (typeof val === "boolean") {
      details.push({ label: key, hint, value: val ? "да" : "нет" });
    } else if (typeof val === "number") {
      details.push({ label: key, hint, value: String(val), mono: true });
    } else if (Array.isArray(val)) {
      const shortPrimitives =
        val.length > 0 &&
        val.every(
          (item) =>
            (typeof item === "string" || typeof item === "number" || typeof item === "boolean") &&
            !String(item).includes("\n") &&
            String(item).length <= 80,
        );
      if (val.length === 0) {
        details.push({ label: key, hint, value: "[]", mono: true });
      } else if (shortPrimitives) {
        details.push({ label: key, hint, value: "", tags: val.map(String), mono: true });
      } else {
        details.push({ label: key, hint, value: JSON.stringify(val, null, 2), multiline: true });
      }
    } else {
      details.push({ label: key, hint, value: JSON.stringify(val, null, 2), multiline: true });
    }
  }
  return { details };
}

/**
 * The page side of the built-in IDE MCP server: an external agent asks for a command, the page
 * that owns its MCP session claims the request and answers with the live registry's result. A call
 * already cleared by the agent's judged approval carries `approved`; the standalone dialog remains
 * only for MCP processes that are not attached to a run. The deadline comes from the server, so a
 * confirmation that took too long never runs the command after the agent was told the request expired.
 */
export function listenIdeCommands(api: ReturnType<typeof createCommandService>): () => void {
  const controllers = new Map<string, AbortController>();
  const remembered = new Set<string>();

  const answer = async (event: IdeCommandEvent) => {
    const controller = new AbortController();
    controllers.set(event.id, controller);
    const expiresAt = Number.isFinite(event.expiresAt) ? event.expiresAt : Date.now() + 60_000;
    const timer = setTimeout(() => controller.abort(), Math.max(0, expiresAt - Date.now()));
    const expired = () => controller.signal.aborted || Date.now() >= expiresAt;
    try {
      if (expired()) return;
      // The owner answers at once; another tab waits for its grace period before taking over.
      if (event.owner && event.owner !== pageClientId && event.fallbackAt > Date.now()) {
        await pause(event.fallbackAt - Date.now(), controller.signal);
        if (expired()) return;
      }
      const claim = await post("/api/ide/command-request/claim", {
        id: event.id,
        page: pageClientId,
      });
      if (!claim.ok) {
        await discardResponseBody(claim);
        return;
      }
      if ((await claim.json()).claimed !== true || expired()) return;

      const request = event.request;
      if (
        !event.approved &&
        request.operation === "execute" &&
        request.command &&
        !commandIsSafe(request.command)
      ) {
        const rememberKey = `${event.projectId}\0${request.command}`;
        if (!remembered.has(rememberKey)) {
          const described = request.scope
            ? api.describeCommand(request.scope, request.command, request.args)
            : undefined;
          const formatted = formatCommandArgs(request.args, described?.arguments);
          const decision = await chooseDialog({
            eyebrow: "Агент хочет выполнить команду Projector",
            badge: request.command,
            title: described?.title ?? request.command,
            message: described?.description,
            details: formatted.details,
            code: formatted.code,
            width: "520px",
            confirmLabel: "Выполнить",
            cancelLabel: "Отклонить",
            extraActions: [
              {
                id: "always",
                label: "Всегда для этой команды",
                hint: "Не спрашивать повторно для этой команды в этом проекте до перезагрузки страницы",
              },
            ],
            signal: controller.signal,
          });
          if (expired()) return;
          if (!decision) throw new Error("Пользователь отклонил действие");
          if (decision === "always") remembered.add(rememberKey);
        }
      }
      const output = await untilAbort(
        agentCommandHandler(api, event.projectId)(request, controller.signal),
        controller.signal,
      );
      if (expired()) return;
      await post("/api/ide/command-request/result", {
        id: event.id,
        page: pageClientId,
        output,
      }).then(discardResponseBody);
    } catch (error) {
      // After the deadline the server has already removed the request and told the agent.
      if (expired()) return;
      await post("/api/ide/command-request/result", {
        id: event.id,
        page: pageClientId,
        error: error instanceof Error ? error.message : "Не удалось выполнить команду",
      })
        .then(discardResponseBody)
        .catch(() => undefined);
    } finally {
      clearTimeout(timer);
      controllers.delete(event.id);
    }
  };

  const onRequest = (event: Event) => {
    const detail = (event as CustomEvent<IdeCommandEvent>).detail;
    if (!detail?.id || !detail.projectId) return;
    if (!api.getScopes().some(({ context }) => context.projectId === detail.projectId)) return;
    void answer(detail);
  };
  const onCancel = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: string }>).detail;
    if (detail?.id) controllers.get(detail.id)?.abort();
  };
  window.addEventListener("projector:ide-command-request", onRequest);
  window.addEventListener("projector:ide-command-cancel", onCancel);
  return () => {
    window.removeEventListener("projector:ide-command-request", onRequest);
    window.removeEventListener("projector:ide-command-cancel", onCancel);
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
    remembered.clear();
  };
}
