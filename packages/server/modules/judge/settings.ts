import {
  normalizeJudgeSettings,
  type JudgeSettings,
} from "@ai-projector/core/modules/agent-judge/index.ts";
import { settingsSection } from "../settings-store/index.ts";

const section = settingsSection("judge", normalizeJudgeSettings);

export const readJudgeSettings = section.read;

/** Writes only valid values: scores 4 and 5 can never become automatic. */
export async function writeJudgeSettings(value: unknown): Promise<JudgeSettings> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    if (row.maxRisk !== undefined && row.maxRisk !== 1 && row.maxRisk !== 2 && row.maxRisk !== 3)
      throw new Error("maxRisk должен быть 1, 2 или 3: более высокий риск не автоматизируется");
    if (
      row.confidence !== undefined &&
      row.confidence !== "high" &&
      row.confidence !== "high-medium"
    )
      throw new Error("confidence должен быть high или high-medium");
    if (row.show !== undefined && typeof row.show !== "boolean")
      throw new Error("show должен быть boolean");
    if (row.auto !== undefined && typeof row.auto !== "boolean")
      throw new Error("auto должен быть boolean");
    if (row.yolo !== undefined && typeof row.yolo !== "boolean")
      throw new Error("yolo должен быть boolean");
  }
  return section.set(normalizeJudgeSettings(value));
}
