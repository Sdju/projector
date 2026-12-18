import { resolveChatImage } from "@ai-projector/core/modules/workspace/index.ts";
import { deviceUrl } from "../../../common/utilities/device-url.ts";
import { workspaceAssetUrl } from "../../workspace-api/index.ts";

export function chatImageSource(src: string, projectId: string, turn?: string): string | undefined {
  const target = resolveChatImage(src);
  if (typeof target === "string") return target.startsWith("/") ? deviceUrl(target) : target;
  if (!target || !projectId) return;
  return workspaceAssetUrl(projectId, target.path, target.external, turn) || undefined;
}
