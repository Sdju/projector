import { USAGE_PERIOD_SECONDS } from "@ai-projector/core/modules/usage-analytics/index.ts";
import { createAcpBackend, type AcpProgram } from "../acp/index.ts";
import type { AgentBackend } from "../../agent/index.ts";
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
  cachedAntigravityUsage,
  parseAntigravityCliUsage,
  parseAntigravityResetTime,
  readSavedAntigravityUsage,
  refreshAntigravityUsage,
  resetAntigravityUsageCache,
} from "./usage.ts";
import { antigravityUsageLog, readAntigravityUsageFile } from "./usage-log.ts";
import { antigravityRateModel } from "./usage-proto.ts";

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
  // Ambient API keys switch `agy` off Google OAuth so subscription models return 401.
  scrubEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  // Keep `/logout` out of chat menus so a turn cannot sign out the host CLI session.
  withheldCommands: ["logout"],
  watchPromptOutcome: (sessionId) => watchAntigravityPromptOutcome(sessionId),
  authHint: "Требуется вход в Antigravity: выполните agy или agy acp --login в терминале",
};

export const antigravityBackend: AgentBackend = {
  ...createAcpBackend(antigravityProgram),
  usage: { kind: "function", read: readSavedAntigravityUsage, cache: false },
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
      shortLabel: "G5ч",
      periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    },
    {
      name: "geminiWeekly",
      label: "Gemini · неделя",
      shortLabel: "Gнед",
      periodSeconds: USAGE_PERIOD_SECONDS.week,
    },
    {
      name: "thirdPartyRolling",
      label: "Claude/GPT · 5 часов",
      shortLabel: "3p5ч",
      periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    },
    {
      name: "thirdPartyWeekly",
      label: "Claude/GPT · неделя",
      shortLabel: "3pнед",
      periodSeconds: USAGE_PERIOD_SECONDS.week,
    },
  ],
};

export {
  antigravityRateModel,
  antigravityShellCommand,
  antigravitySkillFile,
  antigravitySkillState,
  antigravityUsageLog,
  cachedAntigravityUsage,
  classifyAntigravityTurnFailure,
  createAntigravityDialect,
  handleAntigravityPermission,
  installAntigravitySkill,
  parseAntigravityCliUsage,
  parseAntigravityResetTime,
  readAntigravityUsageFile,
  refreshAntigravityUsage,
  removeAntigravitySkill,
  renderAntigravitySkill,
  resetAntigravityUsageCache,
  watchAntigravityPromptOutcome,
};
