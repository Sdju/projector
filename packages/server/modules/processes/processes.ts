import { environmentPorts } from "../environments/index.ts";
import {
  createTerminalSession,
  stopTerminalSession,
  terminalSessionText,
} from "../terminal/index.ts";
import type { TerminalSession } from "@ai-projector/core/modules/terminal/index.ts";
import { projectAppUrl } from "@ai-projector/core/modules/app-paths/index.ts";
import { isProcessActive, isProcessRunning } from "@ai-projector/core/modules/project/index.ts";
import type { LaunchMode, ProcessSnapshot, ProcessStatus, Project } from "../projects/index.ts";
import { openWindow } from "../window/index.ts";
import { hotState } from "../hot-state/index.ts";

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+[^\s)]*/i;
const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[mK]`, "g");
const KEY_SEP = "\u0000";

interface Session {
  project: Project;
  commandId: string;
  commandName: string;
  terminal: TerminalSession;
  status: ProcessStatus;
  url: string | null;
  startedAt: string;
  exitCode: number | null;
  pendingWindow: boolean;
  leftover: string;
}

type Listener = (event: string, data: unknown) => void;

// Vite reloads the API modules without stopping their child processes.
// Keep ownership and snapshots across those reloads to avoid duplicate starts.
const state = hotState("projectorProcesses", () => ({
  sessions: new Map<string, Session>(),
  listeners: new Set<Listener>(),
}));
const { sessions, listeners } = state;

function sessionKey(projectId: string, commandId: string): string {
  return `${projectId}${KEY_SEP}${commandId}`;
}

// Earlier versions kept one session per project; move retained PTYs to scenario keys after HMR.
for (const [key, session] of sessions.entries()) {
  const nextKey = sessionKey(session.project.id, session.commandId);
  if (key === nextKey) continue;
  sessions.delete(key);
  if (!sessions.has(nextKey)) sessions.set(nextKey, session);
}

export function onProcessEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: string, data: unknown): void {
  for (const listener of listeners) listener(event, data);
}

function snapshot(session: Session): ProcessSnapshot {
  return {
    projectId: session.project.id,
    commandId: session.commandId,
    commandName: session.commandName,
    terminalId: session.terminal.id,
    status: session.status,
    pid: session.terminal.pid,
    url: session.url,
    startedAt: session.startedAt,
    exitCode: session.exitCode,
  };
}

function idleSnapshot(projectId: string, commandId?: string): ProcessSnapshot {
  return {
    projectId,
    commandId: commandId ?? null,
    commandName: null,
    terminalId: null,
    status: "idle",
    pid: null,
    url: null,
    startedAt: null,
    exitCode: null,
  };
}

function sessionsOf(projectId: string): Session[] {
  return [...sessions.values()].filter((session) => session.project.id === projectId);
}

function primarySession(projectId: string): Session | undefined {
  const list = sessionsOf(projectId);
  const active = list.filter((session) => isProcessActive(session.status));
  const pool = active.length ? active : list;
  let primary: Session | undefined;
  for (const session of pool) {
    if (!primary || session.startedAt >= primary.startedAt) primary = session;
  }
  return primary;
}

function isCurrent(session: Session): boolean {
  return sessions.get(sessionKey(session.project.id, session.commandId)) === session;
}

function consumeChunk(session: Session, chunk: string): void {
  if (!isCurrent(session)) return;
  const data = session.leftover + chunk.replace(ANSI_RE, "");
  const lines = data.split(/\r?\n/);
  session.leftover = (lines.pop() ?? "").slice(-4096);
  for (const line of lines) {
    const match = line.match(URL_RE);
    if (!match) continue;
    if (session.project.environment) {
      const docker = session.terminal.docker;
      const port = Number(new URL(match[0]).port);
      if (docker)
        void environmentPorts(docker.context, docker.containerId!)
          .then((ports) => {
            const address = ports.find((item) => item.container === port);
            if (!address || !isCurrent(session) || session.status !== "running") return;
            session.url = address.url;
            emit("status", snapshot(session));
            maybeOpenWindow(session);
          })
          .catch(() => {});
      continue;
    }
    const url = match[0]
      .replace("0.0.0.0", "localhost")
      .replace("127.0.0.1", "localhost")
      .replace("[::1]", "localhost");
    if (session.url === url) continue;
    session.url = url;
    emit("status", snapshot(session));
    maybeOpenWindow(session);
  }
}

function maybeOpenWindow(session: Session): void {
  if (!session.pendingWindow) return;
  const url = session.url || session.project.url;
  if (!url) return;
  session.pendingWindow = false;
  openWindow(projectAppUrl(session.project.id, session.commandId));
}

export function listSnapshots(): ProcessSnapshot[] {
  return [...sessions.values()].map(snapshot);
}

export function listProjectSnapshots(projectId: string): ProcessSnapshot[] {
  return sessionsOf(projectId).map(snapshot);
}

/** Tail of the last run's terminal output, or null when the project has no session. */
export function processOutput(projectId: string, commandId?: string, lines = 40): string | null {
  const session =
    commandId !== undefined
      ? sessions.get(sessionKey(projectId, commandId))
      : primarySession(projectId);
  if (!session) return null;
  try {
    return terminalSessionText(projectId, session.terminal.id, lines).text;
  } catch {
    return null;
  }
}

export function getSnapshot(projectId: string, commandId?: string): ProcessSnapshot {
  if (commandId !== undefined) {
    const session = sessions.get(sessionKey(projectId, commandId));
    return session ? snapshot(session) : idleSnapshot(projectId, commandId);
  }
  const session = primarySession(projectId);
  return session ? snapshot(session) : idleSnapshot(projectId);
}

export function startProject(
  project: Project,
  commandId?: string,
  mode?: LaunchMode,
  replacingId?: string,
): ProcessSnapshot {
  const command =
    project.commands.find((item) => item.id === (commandId ?? project.defaultCommandId)) ??
    (commandId === undefined ? project.commands[0] : undefined);
  if (!command && commandId !== undefined)
    throw new Error(`Сценарий запуска не найден: ${commandId}`);
  if (!command) throw new Error("Нет команды для запуска");
  const key = sessionKey(project.id, command.id);
  const current = sessions.get(key);
  if (current && isProcessActive(current.status)) {
    throw new Error(`Сценарий «${command.name}» уже запущен`);
  }
  if (replacingId) {
    for (const [otherKey, item] of sessions.entries()) {
      if (item.terminal.id === replacingId && otherKey !== key) {
        sessions.delete(otherKey);
        break;
      }
    }
  }

  let session: Session;
  const terminal = createTerminalSession(
    project,
    { program: "shell", commandId: command.id },
    {
      output: (data) => {
        if (session && isCurrent(session)) consumeChunk(session, data);
      },
      exit: (code) => {
        if (!session || !isCurrent(session)) return;
        session.exitCode = code;
        session.status = session.status !== "stopping" && code !== 0 ? "error" : "idle";
        emit("status", snapshot(session));
      },
    },
    replacingId,
  );
  // A scenario's own address and mode win over the project's; the project supplies the rest.
  const url = command.url || project.url || "";
  session = {
    project,
    commandId: command.id,
    commandName: command.name,
    terminal,
    status: "running",
    url: project.environment ? null : url || null,
    startedAt: terminal.startedAt,
    exitCode: null,
    pendingWindow: (mode ?? command.mode ?? project.mode) === "window",
    leftover: "",
  };
  sessions.delete(key);
  sessions.set(key, session);
  emit("status", snapshot(session));
  emit("terminal-started", { projectId: project.id, sessionId: terminal.id });

  if (session.pendingWindow && url && !project.environment) {
    setTimeout(() => {
      if (sessions.get(key) !== session || session.status !== "running") return;
      if (!session.url) session.url = url;
      maybeOpenWindow(session);
    }, 1600);
  }

  return snapshot(session);
}

function stopSession(session: Session): ProcessSnapshot {
  if (!isProcessRunning(session.status)) return snapshot(session);
  // A run whose terminal is already gone (for example, it exited) has nothing left to stop.
  try {
    session.status = "stopping";
    emit("status", snapshot(session));
    stopTerminalSession(session.project.id, session.terminal.id);
  } catch {
    session.status = "idle";
    emit("status", snapshot(session));
  }
  return snapshot(session);
}

export function stopProject(projectId: string, commandId?: string): ProcessSnapshot {
  if (commandId !== undefined) {
    const session = sessions.get(sessionKey(projectId, commandId));
    return session ? stopSession(session) : idleSnapshot(projectId, commandId);
  }
  const list = sessionsOf(projectId);
  if (!list.length) return idleSnapshot(projectId);
  let stopped: ProcessSnapshot | undefined;
  for (const session of list) {
    if (isProcessRunning(session.status)) stopped = stopSession(session);
  }
  if (stopped) return stopped;
  return list.some((session) => isProcessActive(session.status))
    ? getSnapshot(projectId)
    : idleSnapshot(projectId);
}
