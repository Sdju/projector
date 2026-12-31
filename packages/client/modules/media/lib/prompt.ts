import { chipText, type MessagePart } from "@ai-projector/core/modules/agent-message/index.ts";
import type { MediaInputSource } from "@ai-projector/core/modules/media/index.ts";
import { isLocalPath } from "../../../common/utilities/file-path.ts";

const IMAGE_PATH = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

export interface ResolvedMediaPrompt {
  text: string;
  images: MediaInputSource[];
}

/**
 * Splits a rich prompt into clean text and image input sources. Attached images and image file
 * chips become `input.images` when the selected capability accepts them, and are omitted from
 * the plain prompt text so models do not receive raw `[file.png]` placeholders.
 */
export function extractMediaPrompt(
  prompt: string,
  parts: readonly MessagePart[],
  options: { projectId?: string; includeImages: boolean },
): ResolvedMediaPrompt {
  if (!parts.length) return { text: prompt.trim(), images: [] };

  const images: MediaInputSource[] = [];
  const seen = new Set<string>();
  let text = "";

  for (const part of parts) {
    if (part.type === "image") {
      if (options.includeImages && !seen.has(`attachment:${part.id}`)) {
        seen.add(`attachment:${part.id}`);
        images.push({ attachmentId: part.id, mime: part.mime });
      }
      text += " ";
      continue;
    }
    if (
      options.includeImages &&
      part.type === "file" &&
      !part.directory &&
      IMAGE_PATH.test(part.path)
    ) {
      const external = isLocalPath(part.path);
      const projectId = !external ? options.projectId : undefined;
      const key = `file:${projectId ?? ""}:${part.path}`;
      if (!seen.has(key)) {
        seen.add(key);
        images.push({ path: part.path, ...(projectId ? { projectId } : {}) });
      }
      text += " ";
      continue;
    }
    text += part.type === "text" ? part.text : chipText(part);
  }

  return {
    text: text
      .replace(/[ \t]{2,}/g, " ")
      .replace(/^ +| +$/gm, "")
      .trim(),
    images,
  };
}
