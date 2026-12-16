import { USAGE_PERIOD_SECONDS } from "@ai-projector/core/modules/usage-analytics/index.ts";
import { createAcpBackend, type AcpProgram } from "../acp/index.ts";
import type { AgentBackend, AgentControl, AgentSelection } from "../../agent/index.ts";
import { antigravityShellCommand, createAntigravityDialect } from "./dialect.ts";
import { handleAntigravityPermission } from "./permission.ts";
import {
  antigravitySkillFile,
  antigravitySkillState,
  installAntigravitySkill,
  removeAntigravitySkill,
  renderAntigravitySkill,
} from "./skill.ts";
import { classifyAntigravityTurnFailure, watchAntigravityPromptOutcome } from "./turn-outcome.ts";
import {
  ANTIGRAVITY_USAGE_TIMEOUT_MS,
  parseAntigravityCliUsage,
  parseAntigravityResetTime,
  readAntigravityUsage,
  runAntigravityUsageCommand,
} from "./usage.ts";
import { antigravityUsageLog, readAntigravityUsageFile } from "./usage-log.ts";
import { antigravityRateModel } from "./usage-proto.ts";

/**
 * Antigravity opens ACP sessions in `default`, where every shell command requests permission and
 * offers only one-shot allow/deny. Prefer `auto`: safe commands and edits run, irreversible ones
 * still ask. An explicit user choice (including `default`) wins.
 */
function antigravityDefaultSelection(controls: AgentControl[]): AgentSelection {
  const mode = controls.find((control) => control.category === "mode");
  if (!mode || mode.current !== "default") return {};
  if (!mode.options.some((option) => option.value === "auto")) return {};
  return { [mode.id]: "auto" };
}

/**
 * Google Antigravity CLI through its official ACP mode (`agy acp`). Runs the unmodified `agy`
 * harness over stdio while keeping `AGENTS.md` and `.gemini/skills` natively owned by `agy`.
 */
export const antigravityProgram: AcpProgram = {
  id: "antigravity",
  label: "Antigravity",
  command: "agy",
  args: ["acp"],
  terminal: { program: "agy", executable: "agy", title: "Antigravity" },
  dialect: createAntigravityDialect,
  shellCommand: antigravityShellCommand,
  permissionRequest: handleAntigravityPermission,
  defaultSelection: antigravityDefaultSelection,
  // Ambient API keys switch `agy` off Google OAuth so subscription models return 401.
  scrubEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  // Keep `/logout` out of chat menus so a turn cannot sign out the host CLI session.
  withheldCommands: ["logout"],
  watchPromptOutcome: (sessionId) => watchAntigravityPromptOutcome(sessionId),
  authHint: "Требуется вход в Antigravity: выполните agy или agy acp --login в терминале",
};

export const antigravityBackend: AgentBackend = {
  ...createAcpBackend(antigravityProgram),
  usage: {
    kind: "function",
    read: () => readAntigravityUsage(),
    timeoutMs: ANTIGRAVITY_USAGE_TIMEOUT_MS,
  },
  selectUsageWindows({ model = "" }, names) {
    const group = /gemini/i.test(model)
      ? "gemini"
      : /claude|gpt/i.test(model)
        ? "thirdParty"
        : null;
    return group ? names.filter((name) => name.startsWith(group)) : [];
  },
  usageLog: antigravityUsageLog,
  usageWindows: [
    {
      name: "geminiRolling",
      label: "Gemini · 5 часов",
      shortLabel: "5ч",
      group: "Gemini",
      periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    },
    {
      name: "geminiWeekly",
      label: "Gemini · неделя",
      shortLabel: "нед",
      group: "Gemini",
      periodSeconds: USAGE_PERIOD_SECONDS.week,
    },
    {
      name: "thirdPartyRolling",
      label: "Claude и GPT · 5 часов",
      shortLabel: "5ч",
      group: "Claude и GPT",
      groupShort: "Claude",
      periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    },
    {
      name: "thirdPartyWeekly",
      label: "Claude и GPT · неделя",
      shortLabel: "нед",
      group: "Claude и GPT",
      groupShort: "Claude",
      periodSeconds: USAGE_PERIOD_SECONDS.week,
    },
  ],
};

export {
  antigravityDefaultSelection,
  antigravityRateModel,
  antigravityShellCommand,
  antigravitySkillFile,
  antigravitySkillState,
  antigravityUsageLog,
  classifyAntigravityTurnFailure,
  createAntigravityDialect,
  handleAntigravityPermission,
  installAntigravitySkill,
  parseAntigravityCliUsage,
  parseAntigravityResetTime,
  readAntigravityUsage,
  readAntigravityUsageFile,
  removeAntigravitySkill,
  renderAntigravitySkill,
  runAntigravityUsageCommand,
  watchAntigravityPromptOutcome,
};
