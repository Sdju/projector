import { commandArgs } from "../../../common/utilities/commands.ts";
import type { WorkspaceCapability } from "../../workspace-api/index.ts";
import type { EditorCommandContext } from "./editor-commands.ts";

export function registerTabCommands(ctx: EditorCommandContext) {
  const { register, openTab } = ctx;
  // A kind that wants a command declares it; the workspace does not know the kinds.
  for (const kind of ctx.tabTypes.list()) {
    const { id, command } = kind;
    if (command)
      register(
        command.id,
        command.title,
        (args) => {
          let params: Record<string, unknown> | undefined;
          if (command.arguments) {
            // Only the declared arguments become tab parameters, and all of them are required.
            const given = commandArgs(args);
            params = {};
            for (const key of Object.keys(command.arguments)) {
              const value = given[key];
              if (typeof value !== "string" || !value) return;
              params[key] = value;
            }
          } else {
            params = kind.create?.();
            // A given optional parameter replaces the new instance's own: it names an existing one.
            const given = commandArgs(args);
            for (const key of Object.keys(command.optional ?? {})) {
              const value = given[key];
              if (typeof value === "string" && value) params = { ...params, [key]: value };
            }
          }
          openTab(id, params);
          ctx.onOpenTab?.();
        },
        () => true,
        command.requires as WorkspaceCapability | undefined,
        { description: command.description, arguments: command.arguments ?? command.optional },
      );
  }
}
