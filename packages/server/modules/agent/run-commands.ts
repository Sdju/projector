import { hotState } from "../hot-state/index.ts";
import type { CommandRequest } from "./command-bridge.ts";

type Commands = (request: CommandRequest) => Promise<unknown>;

/** Commands the server answers for a run itself, ahead of the page: a universal bot's catalog. */
export interface CommandOverlay {
  projectId?: string;
  /** Describe and execute in these scopes never reach the page. */
  scopes: ReadonlySet<string>;
  commands: Commands;
}

export interface CommandList {
  scopes?: unknown[];
  commands?: { id?: unknown }[];
}

/** By run id: the built-in MCP process of an external agent asks over HTTP, outside the run. */
const overlays = hotState("projectorRunCommandOverlays", () => new Map<string, CommandOverlay>());

export function registerRunCommandOverlay(runId: string, overlay: CommandOverlay): () => void {
  overlays.set(runId, overlay);
  return () => {
    if (overlays.get(runId) === overlay) overlays.delete(runId);
  };
}

export function runCommandOverlay(runId: string): CommandOverlay | undefined {
  return overlays.get(runId);
}

export function mergeLists(own: CommandList, page: CommandList | undefined): CommandList {
  const ids = new Set((own.commands ?? []).map((command) => command.id));
  return {
    scopes: [...(own.scopes ?? []), ...(page?.scopes ?? [])],
    commands: [
      ...(own.commands ?? []),
      ...(page?.commands ?? []).filter((command) => !ids.has(command.id)),
    ],
  };
}

/** The overlay's commands first; the page keeps its own scopes and the commands the overlay lacks. */
export function withCommandOverlay(overlay: CommandOverlay, page?: Commands): Commands {
  return async (request) => {
    if (request.operation !== "list") {
      if (!page || (request.scope && overlay.scopes.has(request.scope)))
        return overlay.commands(request);
      return page(request);
    }
    const own = (await overlay.commands(request)) as CommandList;
    if (!page) return own;
    const other = (await page(request).catch(() => undefined)) as CommandList | undefined;
    return mergeLists(own, other);
  };
}
