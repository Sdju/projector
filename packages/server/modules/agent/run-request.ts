import { collectAnswer, savePageAnswer } from "./saved-answer.ts";
import { chatChanged } from "./change-events.ts";
import { reserveChat } from "./chat-reservation.ts";
import { captureChatImages } from "./chat-images.ts";
import type { ServerResponse } from "node:http";
import {
  createApprovalBridge,
  createCommandBridge,
  createQuestionBridge,
  createSecretBridge,
} from "./command-bridge.ts";
import {
  createRun,
  JOB_CHAT,
  pruneRuns,
  readRun,
  rememberSession,
  removeRun,
  schedulePrune,
  trackRun,
} from "./agent-runs.ts";
import { clearRecentRunForChat, setRecentRunResume } from "./recent-runs.ts";
import { trackEventStream } from "./event-streams.ts";
import { requestFrom } from "./request.ts";
import {
  registerRunCommandOverlay,
  withCommandOverlay,
  type CommandOverlay,
} from "./run-commands.ts";
import { failureFromError, supplementFailureQuotaReset } from "./failure.ts";
import { collectRunResult } from "./run-result.ts";
import { abortChatResume } from "./chat-resume.ts";
import { isHostedAgent, runAgent } from "./registry.ts";
import { driveRun, isRunDriven, joinRun, type RunViewer } from "./run-hub.ts";
import { broadcastEvent, hasEventClient } from "../events/index.ts";
import { asString, json } from "../transport/index.ts";
import { resolveJudgeSettings } from "@ai-projector/core/modules/agent-judge/index.ts";
import { readLiveChatJudge } from "./judge-store.ts";
import { createJudgeContext, createJudgedApproval, readJudgeSettings } from "../judge/index.ts";

interface RunInput {
  res: ServerResponse;
  body: Record<string, unknown>;
  botCommands?: (botId: string, chat: string) => CommandOverlay;
}

/**
 * Starts an answer, or rejoins one that a hosted process is still producing. A page that opens
 * the same chat watches the run this server already drives: attaching to the host again would
 * replace the socket of the page that got there first.
 */
export async function handleAgentRun(input: RunInput): Promise<void> {
  const chat = asString(input.body.chat);
  if (!chat || asString(input.body.attach)) return serveRun(input);
  const resume = abortChatResume(chat);
  if (resume) await resume;
  const release = reserveChat(chat);
  if (!release) {
    json(input.res, 409, { code: "chat_busy", error: "В чате уже выполняется ход" });
    return;
  }
  try {
    await serveRun(input, release);
  } finally {
    release();
  }
}

async function serveRun({ res, body, botCommands }: RunInput, release?: () => void): Promise<void> {
  // A page with its own events stream asks for the answer there: the request returns at once and
  // holds no connection (a browser allows few per origin for all its tabs). Others get an SSE body.
  const client = asString(body.client);
  const stream = asString(body.stream);
  const viaEvents = !!client && !!stream;
  if (viaEvents && !hasEventClient(client)) {
    json(res, 409, { error: "Поток событий страницы не открыт" });
    return;
  }
  const attachId = asString(body.attach);
  // A rejoined run repeats the request an earlier server stored; a new one reads it from the body.
  const stored = attachId ? await readRun(attachId) : null;
  if (attachId && !stored) {
    json(res, 404, { error: "Ход агента не найден" });
    return;
  }
  const created = stored ? undefined : await requestFrom(body);
  // What the client can show is stored with the run: a runner that outlives this request needs it.
  const request = stored ?? {
    ...created!.request,
    assistantId: asString(body.assistantId) || undefined,
    projectId: asString(body.projectId) || undefined,
    chat: asString(body.chat) || undefined,
    approvals: body.approvals === true,
    commandBridge: body.commandBridge === true,
  };
  const backend = request.backend;
  const hosted = isHostedAgent(backend);
  // Non-hosted agents cannot reconnect to a process. Only a live driver can replay them.
  if (attachId && !hosted && !isRunDriven(attachId)) {
    json(res, 404, { error: "Ход агента уже завершён" });
    return;
  }
  const startedAt = Date.now();
  const run = hosted
    ? { id: attachId || (await createRun(request)), attach: !!attachId }
    : undefined;
  if (hosted && !attachId) {
    void pruneRuns().catch(() => {});
    if (request.chat && !request.chat.startsWith(JOB_CHAT))
      void clearRecentRunForChat(request.chat).catch(() => {});
  }
  // A new message is a decision to continue now: a plan waiting for the reset is no longer needed.
  if (!attachId && request.chat && !request.chat.startsWith(JOB_CHAT)) {
    void setRecentRunResume(request.chat, null).catch(() => {});
  }

  if (viaEvents) {
    json(res, 202, { accepted: true, ...(run ? { run: run.id } : {}) });
  } else
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // The page keeps the id even if the stream breaks before its first event.
      ...(run ? { "X-Agent-Run": run.id } : {}),
    });
  // The newcomer gets the answer so far and then the live events, like the first page sees them.
  if (attachId && isRunDriven(attachId)) {
    let closed = false;
    let untrackStream: (() => void) | undefined;
    let release: (() => void) | undefined;
    const stop = () => {
      if (closed) return;
      closed = true;
      untrackStream?.();
      release?.();
    };
    const viewer: RunViewer = {
      key: viaEvents ? client : undefined,
      emit(event, data) {
        if (closed) return;
        if (viaEvents) broadcastEvent("agent", { stream, event, data }, client);
        else if (!res.writableEnded)
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      close() {
        if (closed) return;
        closed = true;
        untrackStream?.();
        if (viaEvents) broadcastEvent("agent", { stream, event: "end", data: {} }, client);
        else if (!res.writableEnded) res.end();
        release?.();
      },
    };
    const leave = joinRun(attachId, viewer);
    if (leave) {
      const left = () => {
        leave();
        stop();
      };
      untrackStream = viaEvents ? trackEventStream(stream, client, left) : undefined;
      if (!viaEvents) {
        res.on("close", left);
        await new Promise<void>((resolve) => (release = resolve));
      }
      return;
    }
  }
  // A closed page only detaches from a hosted run, which keeps going and can be rejoined;
  // other agents stop with their request. Stopping a hosted run is the explicit cancel.
  const abort = new AbortController();
  let detached = false;
  let driver: ReturnType<typeof driveRun> | undefined;
  let untrackStream: (() => void) | undefined;
  const send = (event: string, data: unknown): boolean => {
    if (viaEvents) {
      if (!hasEventClient(client)) return false;
      broadcastEvent("agent", { stream, event, data }, client);
      return true;
    }
    if (res.writableEnded) return false;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  };
  const viewer: RunViewer = {
    key: viaEvents ? client : undefined,
    emit(event, data) {
      if (!detached) send(event, data);
    },
    close() {
      untrackStream?.();
      if (viaEvents) broadcastEvent("agent", { stream, event: "end", data: {} }, client);
      else if (!res.writableEnded) res.end();
    },
  };
  driver = run ? driveRun(run.id, viewer) : undefined;
  const detach = () => {
    if (detached) return;
    detached = true;
    driver?.leave();
    if (!hosted) abort.abort();
  };
  untrackStream = viaEvents ? trackEventStream(stream, client, detach) : undefined;
  if (!viaEvents) res.on("close", detach);
  const untrack = run ? trackRun(run.id, () => abort.abort()) : undefined;
  const result = collectRunResult(
    (session) => {
      // Also save sessions produced after the last page detached.
      if (run && !run.attach) void rememberSession(run.id, session).catch(() => {});
    },
    { backend },
  );
  const content =
    request.chat && request.assistantId && !request.chat.startsWith(JOB_CHAT)
      ? collectAnswer(backend)
      : undefined;
  const images = captureChatImages(request);
  const judgeContext = createJudgeContext(request);
  const emit = result.capture((event, data) => {
    content?.observe(event, data);
    images?.observe(event, data);
    judgeContext.observe(event, data);
    if (driver) driver.publish(event, data);
    else if (!detached && (!viaEvents || !res.writableEnded)) send(event, data);
  });
  if (run) emit("run", { id: run.id });
  if (created?.worktree) emit("worktree", created.worktree);
  const approval = body.approvals === true ? createApprovalBridge(emit, abort.signal) : undefined;
  // ACP asks through this server even when its agent process is hosted; Projector and Claude Code
  // ask inside their own runner, where `hosted-runner.ts` wraps the same approval.
  const approve = approval
    ? createJudgedApproval({
        approve: approval,
        emit: (event, data) => emit(event, data),
        settings: async () =>
          resolveJudgeSettings(
            await readJudgeSettings(),
            readLiveChatJudge(request.chat, request.judge),
          ),
        cwd: request.cwd,
        backend,
        signal: abort.signal,
        context: judgeContext,
      })
    : approval;
  // A bot role survives `requestFrom` only when the bot exists; without a project it is universal.
  const overlay =
    botCommands && !request.projectId && request.role?.botId
      ? botCommands(request.role.botId, request.chat ?? "")
      : undefined;
  const pageCommands =
    body.commandBridge === true ? createCommandBridge(emit, abort.signal) : undefined;
  const unregisterOverlay = overlay && run ? registerRunCommandOverlay(run.id, overlay) : undefined;
  try {
    await runAgent({
      ...request,
      backend,
      run,
      commands: overlay ? withCommandOverlay(overlay, pageCommands) : pageCommands,
      ...(overlay ? { commandOverlay: true } : {}),
      approve,
      ask:
        body.approvals === true
          ? createQuestionBridge(emit, abort.signal, undefined, judgeContext.answer)
          : undefined,
      secret: body.approvals === true ? createSecretBridge(emit, abort.signal) : undefined,
      abort: abort.signal,
      emit,
    });
  } catch (error) {
    const info = await supplementFailureQuotaReset(failureFromError(error), backend);
    emit("error", { error: info.message, failure: info });
  } finally {
    unregisterOverlay?.();
  }
  try {
    await images?.finish();
    if (content && request.chat && request.assistantId) {
      // A user-stopped run already detached its page, which persists its own stopped turn;
      // bumping continuationRevision here would cause the next edit/send to fail with 409.
      const committed = await savePageAnswer(request.chat, request.assistantId, content.finish(), {
        bumpRevision: !abort.signal.aborted,
      });
      if (committed) {
        const seen = driver
          ? driver.publish("history-committed", committed)
          : !detached && send("history-committed", committed);
        if (!seen) chatChanged(request.chat);
      }
    }
    if (run && !request.chat?.startsWith(JOB_CHAT)) {
      const session = result.session ?? request.session ?? request.sessionId;
      await result.record(
        {
          id: run.id,
          backend,
          projectId: request.projectId ?? "",
          chat: request.chat ?? "",
          topic: request.message.trim().slice(0, 120),
          ...(session ? { session } : {}),
          ...(request.cwd ? { cwd: request.cwd } : {}),
          ...(request.selection ? { selection: request.selection } : {}),
          ...(request.permissionMode ? { permissionMode: request.permissionMode } : {}),
          startedAt: stored?.startedAt ?? startedAt,
        },
        abort.signal.aborted,
      );
    }
    // The answer reached a page, or the user cancelled it: nothing is left to rejoin.
    if (run) {
      const removed =
        ((driver?.delivered() ?? false) || abort.signal.aborted) &&
        (await removeRun(run.id).catch(() => false));
      if (!removed) schedulePrune();
    }
  } finally {
    untrack?.();
    release?.();
    driver?.finish();
    if (!driver) {
      if (viaEvents) {
        untrackStream?.();
        if (!detached) broadcastEvent("agent", { stream, event: "end", data: {} }, client);
      } else if (!res.writableEnded) res.end();
    }
  }
}
