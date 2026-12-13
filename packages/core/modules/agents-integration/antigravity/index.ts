export type AntigravitySkillStatus = "missing" | "installed" | "outdated";

/** State of the user-installed Antigravity skill (`~/.gemini/config/skills/projector/SKILL.md`). */
export interface AntigravitySkillState {
  status: AntigravitySkillStatus;
  name: string;
  file: string;
  /** Latest generated `SKILL.md` content, so the user can inspect it before installing. */
  content: string;
}

export interface AntigravityUsageWindow {
  usedPercent: number;
  resetsAt: number | null;
  limited: boolean;
}

export type AntigravityUsageWindowName =
  | "geminiRolling"
  | "geminiWeekly"
  | "thirdPartyRolling"
  | "thirdPartyWeekly";

/**
 * Quota windows measured by the background watch with the official CLI (`agy usage --json`).
 * `idle` means the first read of this server session has not finished yet.
 */
export interface AntigravityUsage {
  status: "idle" | "ready" | "unavailable";
  windows: Partial<Record<AntigravityUsageWindowName, AntigravityUsageWindow>> | null;
  checkedAt: number;
  message: string | null;
}
