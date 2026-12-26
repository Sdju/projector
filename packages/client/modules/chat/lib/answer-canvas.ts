import type { CanvasBlock } from "@ai-projector/core/modules/canvas/index.ts";
import type { AgentTurn } from "../../agent-core/index.ts";
import { splitMessage, isWidgetName, parseWidgetSource } from "../../widget-runtime/index.ts";
import { renderMarkdown } from "./markdown.ts";
import { chatImageSource } from "./image-source.ts";

async function snapshot(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Вложение ответа недоступно");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || blob.size > 1024 * 1024)
    throw new Error("Для Canvas нужно изображение до 1 МиБ");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Не удалось прочитать вложение"));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function answerCanvas(project: string, chat: string, turn: AgentTurn) {
  const blocks: CanvasBlock[] = [];
  const scripts: string[] = [];
  const parts = splitMessage(turn.text, { known: (name) => isWidgetName(name, project) });
  for (const part of parts) {
    const id = "answer-" + blocks.length;
    if (part.type === "markdown") {
      if (!part.text.trim()) continue;
      const images: Record<string, string> = Object.create(null);
      renderMarkdown(part.text, {
        resolveImage(src) {
          const url = chatImageSource(src, project, turn.id);
          if (url && !/^(?:https?:|data:)/i.test(src) && !src.startsWith("//")) images[src] = url;
          return url;
        },
      });
      for (const [src, url] of Object.entries(images)) images[src] = await snapshot(url);
      blocks.push({ id, type: "markdown", text: part.text, images });
    } else if (!part.complete) throw new Error("Разметка ответа не завершена");
    else if (part.type === "script") scripts.push(part.source);
    else {
      const { template, script } = parseWidgetSource(part.source);
      blocks.push({ id, type: "view", template, script });
    }
  }
  const script =
    scripts.length <= 1
      ? scripts[0]
      : scripts.map((code) => "Object.assign(scope, (()=>{\n" + code + "\n})());").join("\n") +
        "\nreturn {...scope}";
  const title =
    parts
      .find((p) => p.type === "markdown")
      ?.text.trim()
      .split("\n")[0]
      ?.replace(/^#+\s*/, "")
      .slice(0, 120) || "Ответ агента";
  return {
    title,
    blocks,
    script,
    data: { origin: { chat, turnId: turn.id, at: turn.at ?? null } },
  };
}
