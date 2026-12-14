import type { AgentRunOptions } from "../../agent/index.ts";
import type { AcpConnection, AcpError } from "./acp-client.ts";
import { sessionMcpServers, type AcpMcpServer, type McpSupport } from "./mcp-config.ts";

/**
 * Resume the native session when the agent supports it, otherwise start a fresh one. The ACP
 * `session/load` response has no `sessionId`, so the requested one is kept; an agent without
 * `loadSession`, or a load that finds no such session, falls back to `session/new` with the
 * replayed history. Any other load error is reported as is. If the agent refuses until
 * authenticated, the first advertised method is used once.
 */
export async function openSession(
  connection: AcpConnection,
  options: AgentRunOptions,
  authMethods: { id?: string }[],
  replay: (active: boolean) => void,
  canLoad = true,
  mcp: McpSupport = {},
  extraMcp: AcpMcpServer[] = [],
  roleMcp?: readonly string[],
  authHint?: string,
  canResume = false,
): Promise<{ sessionId: string; resumed: boolean; result: unknown }> {
  const servers = () => sessionMcpServers(options.cwd, mcp, extraMcp, roleMcp);
  const start = async () => {
    let missing = false;
    if (options.sessionId && canResume) {
      try {
        const resumed = await connection.request("session/resume", {
          sessionId: options.sessionId,
          cwd: options.cwd,
          mcpServers: await servers(),
        });
        return { sessionId: options.sessionId, resumed: true, result: resumed };
      } catch (error) {
        if ((error as AcpError).fatal || isAuthError(error)) throw error;
        if (isMissingSession(error)) missing = true;
        else if (!isMethodUnsupported(error)) throw error;
      }
    }
    if (options.sessionId && canLoad && !missing) {
      replay(true);
      try {
        const loaded = await connection.request("session/load", {
          sessionId: options.sessionId,
          cwd: options.cwd,
          mcpServers: await servers(),
        });
        return { sessionId: options.sessionId, resumed: true, result: loaded };
      } catch (error) {
        // A dead connection or a missing login must surface as is; only a session that is gone
        // (moved project, pruned transcript) falls back to a fresh one.
        if ((error as AcpError).fatal || isAuthError(error) || !isMissingSession(error))
          throw error;
      } finally {
        replay(false);
      }
    }
    const created = (await connection.request("session/new", {
      cwd: options.cwd,
      mcpServers: await servers(),
    })) as { sessionId: string };
    return { sessionId: created.sessionId, resumed: false, result: created };
  };
  try {
    return await start();
  } catch (error) {
    if (!isAuthError(error)) throw error;
    if (authHint) {
      const hintError = new Error(authHint) as AcpError;
      hintError.code = 401;
      throw hintError;
    }
    const methodId = authMethods.find((method) => method.id)?.id;
    if (!methodId) throw error;
    await connection.request("authenticate", { methodId });
    return await start();
  }
}

function isMethodUnsupported(error: unknown): boolean {
  if ((error as { code?: number } | null)?.code === -32601) return true;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /method not found|not implemented|unsupported/i.test(message);
}

/** The requested native session is gone; a fresh one is the only way to continue. */
function isMissingSession(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /no such session|unknown session|session .*not found|failed to load session/i.test(
    message,
  );
}

/** The agent refuses a session until the CLI is authenticated. */
function isAuthError(error: unknown): boolean {
  const code = (error as { code?: number } | null)?.code;
  if (code === 401) return true;
  const message = error instanceof Error ? error.message : "";
  return /authenticat|auth required|not logged|login|log in|авториз/i.test(message);
}
