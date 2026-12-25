import type { JudgeSettings } from "@ai-projector/core/modules/agent-judge/index.ts";
import {
  requestJson,
  type RequestJsonOptions,
} from "../../../../../common/utilities/request-json.ts";

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Судья недоступен", ...options });
}

export function readJudgeSettings(): Promise<JudgeSettings> {
  return call<JudgeSettings>("/api/agent/judge");
}

export function writeJudgeSettings(value: JudgeSettings): Promise<JudgeSettings> {
  return call<JudgeSettings>("/api/agent/judge", { method: "PUT", json: value });
}
