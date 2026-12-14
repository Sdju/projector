import type { AcpProgram, AgentBackend, PluginCodeApi } from "./api.ts";
import { createCursorDialect } from "./dialect.ts";
import { showCursorImage } from "./images.ts";
import { cursorPermissionInput, cursorShellCommand } from "./permission.ts";
import { createCursorPlan } from "./plan.ts";
import { askCursorQuestions } from "./questions.ts";
import { normalizeGrokControls } from "./controls.ts";
import { normalizeCursorSelection } from "./selection.ts";
import { reportCursorTask } from "./task.ts";
import { updateCursorTodos } from "./todos.ts";
import { createCursorUsageLog } from "./usage-log.ts";
import { createGrokUsageProvider, grokUsageWindows, selectGrokUsageWindows } from "./usage.ts";

/** Grok through its ACP-compatible stdio mode, with its picker, questions and plan. */
export function grokProgram(api: PluginCodeApi): AcpProgram {
  return {
    id: "cursor",
    label: "Grok",
    command: "agent",
    args: ["agent", "stdio"],
    terminal: { executable: "agent" },
    dialect: () => createCursorDialect(api),
    shellCommand: cursorShellCommand,
    permissionInput: cursorPermissionInput,
    clientCapabilities: {
      subagents: {},
      _meta: { parameterizedModelPicker: true },
    },
    normalizeSelection: normalizeCursorSelection,
    normalizeControls: normalizeGrokControls,
    extensions: {
      "cursor/ask_question": askCursorQuestions,
      "cursor/create_plan": createCursorPlan,
      "cursor/update_todos": updateCursorTodos,
      "cursor/task": reportCursorTask,
      "cursor/generate_image": showCursorImage,
    },
  };
}

/** The agents this plugin adds to Projector; loaded in-process after the user trusts the package. */
export function createAgents(api: PluginCodeApi): AgentBackend[] {
  const backend = api.createAcpBackend(grokProgram(api));
  const assertUsageRegion = (timeoutMs?: number) => api.network.assertUsageRegion(timeoutMs);
  backend.usage = createGrokUsageProvider(assertUsageRegion);
  backend.usageWindows = grokUsageWindows;
  backend.selectUsageWindows = selectGrokUsageWindows;
  backend.usageLog = createCursorUsageLog(assertUsageRegion);
  backend.plan = { tools: ["create_plan", "update_todos"] };
  return [backend];
}
