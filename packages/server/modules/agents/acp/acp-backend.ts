import { acpProgram, type AcpProgram, registerAcpProgram } from "./acp-programs.ts";
import { acpLaunchAvailable, acpTerminalExecutable } from "./acp-launch.ts";
import {
  attachedImages,
  failureFromAcp,
  promptWithHistory,
  registerAgentMcpApproval,
  waitRunExit,
} from "../../agent/index.ts";
import { featureEnabled, featurePrompt } from "../../agent-features/index.ts";
import { acpIdeMcpServer } from "../ide-mcp/index.ts";
import { sharedSkillsTextFor } from "../../agent-skills/index.ts";
import { roleContext } from "../../agent-roles/index.ts";
import { trustedProjectWidgets } from "../../project-widgets/index.ts";
import { renderWidgetGuide } from "@ai-projector/core/modules/widget-catalog/index.ts";
import type { AgentBackend, AgentBackendId, AgentRunOptions } from "../../agent/index.ts";
import { configuredMcpServers, userMcpServers } from "./mcp-config.ts";
export { sessionMcpServers } from "./mcp-config.ts";
import { elicitForm } from "./acp-elicitation.ts";
import { type AcpConnection, NO_TIMEOUT } from "./acp-client.ts";
import { openSession } from "./acp-session-open.ts";
export { openSession } from "./acp-session-open.ts";
import {
  applySelection,
  modelIdOf,
  resolveSessionControls,
  shownModel,
  taskRunFromControls,
} from "./acp-controls.ts";
import { isCompactCommand } from "./acp-dialect.ts";
import { createAcpEventMapper, stopReasonError } from "./acp-events.ts";
import { settleAcpAnswer } from "./acp-follow-up.ts";
import { acpAdvertisedDelete, initializeAcp, startAcp } from "./acp-process.ts";
import {
  acpCommands,
  acpControls,
  acpDeleteSession,
  acpLoadSession,
  acpSessions,
} from "./acp-tools.ts";
import { promptBlocks } from "./acp-prompt.ts";
import { reserveAcpSession } from "./acp-session-owner.ts";

import { decidePermission } from "./acp-permission.ts";
export { decidePermission, toolCallDetail } from "./acp-permission.ts";
/** An external agent driven through its ACP server over stdio. */
export function createAcpBackend(program: AcpProgram): AgentBackend {
  registerAcpProgram(program);
  const id = program.id;
  const terminalDefaults = {
    program: id,
    executable: id,
    title: program.label,
    ...program.terminal,
  };
  // The executable follows a machine-local override without re-registering the backend.
  const terminal = {
    program: terminalDefaults.program,
    title: terminalDefaults.title,
    get executable() {
      return acpTerminalExecutable(id, terminalDefaults.executable);
    },
  };
  return {
    id,
    label: program.label,
    program: terminal.program,
    terminal,
    launch: true,
    ...(program.nativePromptOnly ? { nativePromptOnly: true } : {}),
    capabilities: {
      hosted: true,
      get deleteSessions() {
        return acpAdvertisedDelete(id);
      },
    },
    run: (options) => run(options, id),
    available: () => acpLaunchAvailable(id),
    controls: (cwd) => acpControls(id, cwd),
    commands: (cwd) => acpCommands(id, cwd),
    sessions: (cwd) => acpSessions(id, cwd),
    loadSession: (cwd, sessionId) => acpLoadSession(id, cwd, sessionId),
    deleteSession: (cwd, sessionId) => acpDeleteSession(id, cwd, sessionId),
    mcpServers: configuredMcpServers,
  };
}

async function run(options: AgentRunOptions, id: AgentBackendId): Promise<void> {
  const program = acpProgram(id);
  const compactCommand = isCompactCommand(options.message, options.parts);
  let sessionId = "";
  const mapper = createAcpEventMapper(options.emit, program.label, program.dialect?.(), {
    compactCommand,
    sessionId: () => sessionId,
    withheldCommands: program.withheldCommands,
  });
  let followUp: ReturnType<NonNullable<typeof program.prepareFollowUp>> | undefined;
  let settling = false;
  // `session/load` replays the whole conversation; those updates are history, not this answer.
  let replaying = false;
  let connection: AcpConnection | undefined;
  const abort = () => {
    if (connection && sessionId) connection.notify("session/cancel", { sessionId });
    void connection?.close();
  };
  const connect = () =>
    startAcp(
      id,
      options.cwd,
      {
        onNotification(method, params) {
          if (method === "session/update") {
            const update = (params.update ?? {}) as Record<string, unknown>;
            // A notice is live, not history: it holds on a replayed session too.
            if (replaying && update.sessionUpdate !== "notice") return;
            const sourceSession = typeof params.sessionId === "string" ? params.sessionId : "";
            if (settling && followUp && !followUp.acceptsUpdates(sourceSession, update)) return;
            mapper.handleUpdate(sourceSession, update);
            return;
          }
          if (replaying) return;
          acpProgram(id).notifications?.[method]?.(options, params);
        },
        onRequest(method, params) {
          const extension = acpProgram(id).extensions?.[method];
          if (extension) return extension(options, params);
          if (method === "elicitation/create")
            return elicitForm(options, params, acpProgram(id).forms);
          if (method !== "session/request_permission")
            throw new Error(`Клиент не поддерживает ${method}`);
          const custom = acpProgram(id).permissionRequest?.(options, params);
          if (custom) return custom;
          return decidePermission(
            options,
            params,
            acpProgram(id).shellCommand,
            id,
            acpProgram(id).permissionInput,
          );
        },
      },
      options.run,
      options.abort,
    );
  const release = await reserveAcpSession(id, options.sessionId, options.run?.id);
  let releaseNew: (() => void) | undefined;
  let keepProcess = false;
  const releaseMcpApproval =
    options.run && options.approve
      ? registerAgentMcpApproval(options.run.id, {
          approve: options.approve,
          agent: id,
          cwd: options.cwd,
          projectId: options.projectId,
          signal: options.abort,
          trusting:
            (options.selection?.["permission-mode"] ?? options.permissionMode) ===
            "bypassPermissions",
        })
      : undefined;
  try {
    options.abort?.throwIfAborted();
    connection = await connect();
    options.abort?.addEventListener("abort", abort, { once: true });
    if (options.abort?.aborted) abort();
    options.emit("status", { phase: "thinking", provider: program.label, model: "" });
    const init = await initializeAcp(connection, id);
    const [ideEnabled, widgetsEnabled, sharedEnabled, roleText] = await Promise.all([
      featureEnabled(id, "ide", options.features),
      program.nativePromptOnly ? false : featureEnabled(id, "widgets", options.features),
      featureEnabled(id, "shared", options.features),
      program.nativePromptOnly ? "" : roleContext(options.role, options.cwd),
    ]);
    const projectWidgets = widgetsEnabled ? await trustedProjectWidgets(options.projectId) : [];
    // A role that names its skills keeps that narrower list; otherwise the feature shares all.
    const sharedSkills =
      sharedEnabled && options.role?.skills === undefined && !program.nativePromptOnly
        ? await sharedSkillsTextFor(options.cwd)
        : "";
    const extraPrompt = [
      roleText,
      projectWidgets.length ? renderWidgetGuide(projectWidgets) : "",
      sharedSkills,
    ]
      .filter(Boolean)
      .join("\n\n");
    const extraMcp = [
      // A universal bot has no project: the server answers its commands by the run id.
      ...((options.projectId || (options.role?.botId && options.run?.id)) && ideEnabled
        ? [acpIdeMcpServer(options.projectId ?? "", options.run?.id)]
        : []),
      ...(options.role?.mcp !== undefined
        ? await userMcpServers(
            options.cwd,
            options.role.mcp,
            init.agentCapabilities?.mcpCapabilities,
          )
        : sharedEnabled
          ? await userMcpServers(options.cwd, undefined, init.agentCapabilities?.mcpCapabilities)
          : []),
    ];
    // A resumed session warns about the model it opened with, before the user's choice applies.
    mapper.holdNotices();
    const session = await openSession(
      connection,
      options,
      init.authMethods ?? [],
      (active) => {
        replaying = active;
      },
      init.agentCapabilities?.loadSession === true,
      init.agentCapabilities?.mcpCapabilities,
      extraMcp,
      options.role?.mcp,
      program.authHint,
      Boolean(init.agentCapabilities?.sessionCapabilities?.resume),
    );
    sessionId = session.sessionId;
    if (sessionId !== options.sessionId)
      releaseNew = await reserveAcpSession(id, sessionId, options.run?.id);
    options.emit("session", { id: sessionId, backend: id });
    // What the agent offers for this session, with the user's choices applied before the prompt.
    const offered = resolveSessionControls(session.result, program.normalizeControls);
    let runModel = modelIdOf(offered);
    if (offered.length) {
      const defaults = program.defaultSelection?.(offered) ?? {};
      const base = { ...defaults, ...options.selection };
      const chosen = program.normalizeSelection?.(base, offered) ?? base;
      const applied = await applySelection(
        connection,
        sessionId,
        offered,
        chosen,
        program.normalizeControls,
      );
      runModel = modelIdOf(applied);
      mapper.setRun(taskRunFromControls(applied));
      options.emit("controls", { controls: applied });
      options.emit("status", {
        phase: "thinking",
        provider: program.label,
        model: shownModel(applied),
      });
    }
    mapper.releaseNotices(runModel);
    const injectedPrompt = program.nativePromptOnly
      ? ""
      : await featurePrompt(id, options.features, extraPrompt);
    const prompt = acpTurnPrompt(
      options.message,
      options.history ?? [],
      injectedPrompt,
      session.resumed,
      program.nativePromptOnly,
    );
    followUp = program.prepareFollowUp?.(sessionId);
    const checkOutcome = await program.watchPromptOutcome?.(sessionId);
    const result = (await connection.request(
      "session/prompt",
      {
        sessionId,
        prompt: promptBlocks(
          prompt,
          options.parts,
          options.cwd,
          init.agentCapabilities?.promptCapabilities?.image === true
            ? await attachedImages(options.parts)
            : [],
        ),
      },
      NO_TIMEOUT,
    )) as { stopReason?: unknown };
    if (options.abort?.aborted) return;
    const stopReason = result?.stopReason;
    const outcomeFailure = await checkOutcome?.(stopReason);
    if (outcomeFailure) {
      options.emit("error", { error: outcomeFailure.message, failure: outcomeFailure });
    } else if (stopReason === "end_turn" || stopReason === "cancelled") {
      // The last child reports as OpenCode wakes the parent: keep the stream and the process.
      settling = true;
      // Preserve the process even if observation itself throws.
      keepProcess = mapper.hadBackground && !!followUp;
      keepProcess = await settleAcpAnswer({
        answer: mapper,
        program,
        followUp,
        onUpdate: (update) => mapper.handleUpdate(sessionId, update),
        disconnected: connection.disconnected,
        incomingActivity: connection.incomingActivity,
        options,
      });
    } else {
      options.emit("error", {
        error: stopReasonError(stopReason),
        failure: failureFromAcp(undefined, stopReason),
      });
    }
  } catch (error) {
    if (!options.abort?.aborted) {
      const failure = failureFromAcp(error);
      options.emit("error", { error: failure.message, failure });
    }
  } finally {
    // A session that failed to open still shows what the agent warned about.
    mapper.releaseNotices();
    options.abort?.removeEventListener("abort", abort);
    if (program.finishAfterBackground && mapper.pendingBackground)
      mapper.stopBackground("Ход прерван до получения итога фоновой задачи");
    try {
      const stop = !keepProcess || !!options.abort?.aborted;
      await connection?.close({ stop });
      if (stop && connection && program.exclusiveSession && options.run)
        await waitRunExit(options.run.id);
    } finally {
      releaseMcpApproval?.();
      releaseNew?.();
      release();
    }
  }
}

/**
 * Builds the text sent to `session/prompt`: thin-client programs (`nativePromptOnly`) always send
 * only the user's own message; others replay chat history and enabled feature text on a fresh session.
 */
export function acpTurnPrompt(
  message: string,
  history: NonNullable<AgentRunOptions["history"]>,
  injectedPrompt: string,
  resumed: boolean,
  nativePromptOnly = false,
): string {
  if (nativePromptOnly || resumed) return message;
  return promptWithHistory(message, history, injectedPrompt);
}
