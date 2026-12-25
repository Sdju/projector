import type {
  ProjectWidgetData,
  ProjectWidgetState,
} from "@ai-projector/core/modules/widget-catalog/index.ts";
import { requestJson, type RequestJsonOptions } from "../../common/utilities/request-json.ts";

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Виджеты проекта недоступны", ...options });
}

export function readProjectWidgets(projectId: string): Promise<ProjectWidgetState> {
  return call<ProjectWidgetState>(
    `/api/agent/project-widgets?projectId=${encodeURIComponent(projectId)}`,
  );
}

export function writeProjectWidgetTrust(
  projectId: string,
  trusted: boolean,
): Promise<ProjectWidgetState> {
  return call<ProjectWidgetState>("/api/agent/project-widgets/trust", {
    method: "PUT",
    json: { projectId, trusted },
  });
}

export function readProjectWidgetData(
  projectId: string,
  widget: string,
): Promise<ProjectWidgetData> {
  return call<ProjectWidgetData>(
    `/api/agent/project-widgets/data?projectId=${encodeURIComponent(projectId)}&widget=${encodeURIComponent(widget)}`,
  );
}
