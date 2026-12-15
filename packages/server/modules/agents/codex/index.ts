import { USAGE_PERIOD_SECONDS } from "@ai-projector/core/modules/usage-analytics/index.ts";
import { createAcpBackend } from "../acp/index.ts";
import type { AgentBackend } from "../../agent/index.ts";
import { codexUsage } from "../../agents-integration/codex/index.ts";
import { createCodexDialect } from "./dialect.ts";
import { codexForms } from "./forms.ts";
import { codexUsageLog } from "./usage-log.ts";

/**
 * Codex through its ACP server. The adapter ships as a package rather than in the CLI, so it prefers
 * a global `codex-acp` binary and only falls back to `npx`, pinned to a reviewed version.
 */
export const codexProgram = {
  id: "codex",
  label: "Codex",
  command: "npx",
  args: ["-y", "@agentclientprotocol/codex-acp@2.14.0"],
  binary: "codex-acp",
  executableEnv: { name: "CODEX_PATH", command: "codex" },
  dialect: createCodexDialect,
  forms: codexForms,
};

export const codexBackend: AgentBackend = {
  ...createAcpBackend(codexProgram),
  usage: { kind: "function", read: codexUsage },
  usageWindows: [
    {
      name: "rolling",
      label: "5 часов",
      shortLabel: "5ч",
      periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    },
    {
      name: "weekly",
      label: "Неделя",
      shortLabel: "нед",
      periodSeconds: USAGE_PERIOD_SECONDS.week,
    },
  ],
  usageLog: codexUsageLog,
};
export { codexUsageLog };
