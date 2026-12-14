import { pruneChatImages } from "./image-cleanup.ts";
import MarkdownIt from "markdown-it";
import { splitMessage } from "@ai-projector/core/modules/agent-answer/index.ts";
import { resolveChatImage } from "@ai-projector/core/modules/workspace/index.ts";
import { readObject, storeObject } from "../artifact-store/index.ts";
import { readProjectImage, readExternalImage } from "../workspace-image/index.ts";
import { historyDatabase } from "./history-store.ts";
import { HttpError } from "../http/index.ts";

interface Answer {
  projectId: string;
  assistantId: string;
  cwd: string;
}
interface Source {
  path: string;
  external: boolean;
}
interface Binding {
  hash: string;
  mime: string;
}
type Image = Awaited<ReturnType<typeof readProjectImage>>;
const pending = new Map<string, Promise<Image>>();
const active = new Map<string, string>();

/** Streaming and first browser request can race. Only the first successful binding wins. */
export function chatImage(answer: Answer, source: Source): Promise<Image> {
  const { projectId, assistantId } = answer;
  const key = JSON.stringify([projectId, assistantId]);
  const identity = [
    projectId,
    assistantId,
    (source.external ? "external:" : "project:") + source.path,
  ];
  const id = JSON.stringify(identity);
  const current = pending.get(id);
  if (current) return current;
  const task = resolve().finally(() => pending.delete(id));
  pending.set(id, task);
  return task;

  async function resolve() {
    const db = historyDatabase();
    const lookup = db.prepare(
      "SELECT hash,mime FROM chat_images WHERE project=? AND turn=? AND source=?",
    );
    const binding = () => lookup.get(...identity) as Binding | undefined;
    const stored = async ({ hash, mime }: Binding) => {
      try {
        return { type: mime, content: await readObject(hash) };
      } catch {
        throw new HttpError(410, "Снимок изображения недоступен");
      }
    };
    const existing = binding();
    if (existing) return stored(existing);
    const cwd = active.get(key);
    const image = source.external
      ? await readExternalImage(source.path)
      : await readProjectImage(cwd ?? answer.cwd, source.path);
    // A workspace URL alone must not create unbounded histories for invented turn ids.
    if (!cwd && !db.prepare("SELECT 1 FROM turns WHERE id=? LIMIT 1").get(assistantId))
      return image;
    const result = await storeObject(image.content, (hash) => {
      return db
        .prepare(
          "INSERT OR IGNORE INTO chat_images(project,turn,source,hash,mime,created) VALUES (?,?,?,?,?,?)",
        )
        .run(...identity, hash, image.type, Date.now());
    });
    try {
      pruneChatImages(db);
    } catch (error) {
      console.warn("Не удалось очистить снимки чата", error);
    }
    return result.changes ? image : stored(binding()!);
  }
}

const markdown = new MarkdownIt({ html: true });
const validate = markdown.validateLink.bind(markdown);
markdown.validateLink = (url) => /^file:/i.test(url) || validate(url);

function* sources(text: string) {
  for (const part of splitMessage(text, { streaming: true })) {
    if (part.type === "markdown" && part.text.includes("![")) {
      for (const token of markdown.parse(part.text, {})) {
        for (const child of token.children ?? []) {
          if (child.type === "image") yield child.attrGet("src");
        }
      }
    } else if (part.type === "widget") {
      const template = part.source.replace(/<script>[\s\S]*?(?:<\/script>|$)/g, "");
      for (const [tag] of template.matchAll(/<Image\s+(?:"[^"]*"|'[^']*'|[^'">])*>/g)) {
        const attrs = tag.matchAll(/\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g);
        const props = new Map(Array.from(attrs, ([, name, a, b]) => [name, a ?? b]));
        if (!props.has("live") && !props.has(":live") && !props.has("v-bind:live"))
          yield props.get("src");
      }
    }
  }
}

/** Observe the actual answer, even if no browser is attached or the bubble is offscreen. */
export function captureChatImages(request: Partial<Answer>) {
  const { projectId, assistantId, cwd } = request;
  if (!projectId || !assistantId || !cwd) return;
  const key = JSON.stringify([projectId, assistantId]);
  active.set(key, cwd);
  const seen = new Set<string>();
  // Keep large galleries from allocating one full image buffer per link at once.
  const lanes = Array.from({ length: 4 }, () => Promise.resolve());
  let nextLane = 0;
  let text = "";
  return {
    observe(event: string, data: unknown) {
      if (event !== "text" && event !== "done") return;
      const chunk = (data as { text?: unknown } | null)?.text;
      if (typeof chunk !== "string" || !chunk) return;
      if (event === "done") {
        text = chunk;
      } else {
        text += chunk;
        if (!/[)>\]]/.test(chunk)) return;
      }
      if (!text.includes("![") && !text.includes("<Image")) return;
      let urls;
      try {
        urls = Array.from(sources(text));
      } catch {
        return;
      }
      for (const src of urls) {
        if (typeof src !== "string" || !src || seen.has(src)) continue;
        const source = resolveChatImage(src);
        if (!source || typeof source === "string") continue;
        seen.add(src);
        const lane = nextLane++ % lanes.length;
        lanes[lane] = lanes[lane]!.then(async () => {
          try {
            await chatImage({ projectId, assistantId, cwd }, source);
          } catch {
            seen.delete(src);
          }
        });
      }
    },
    async finish() {
      await Promise.all(lanes);
      active.delete(key);
    },
  };
}
