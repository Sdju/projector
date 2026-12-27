import type { CanvasBlock, CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { fetchJob, jobFinished, resolveChat, type MessagePart } from "../agent-core/index.ts";
import { canvasRequest } from "./api.ts";

type AgentAction = Extract<CanvasBlock, { type: "agent" }>;
type Execute = (command: string, args: unknown) => Promise<unknown>;

async function roleReply(
  projectId: string,
  role: string,
  task: string,
  parts: MessagePart[] | undefined,
  execute: Execute,
  signal: AbortSignal,
  notify: (message: string) => void,
) {
  const started = (await execute("ide.agent.job.start", {
    role,
    task,
    ...(parts?.length ? { parts } : {}),
  })) as { job: string };
  let rev: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { job } = await fetchJob(started.job, rev === undefined ? 0 : 30, rev, signal);
    if (job.projectId !== projectId || job.id !== started.job)
      throw new Error("Задание не соответствует проекту");
    if (jobFinished(job.status)) {
      if (job.status !== "done" || !job.result?.trim())
        throw new Error(job.error || "Задание завершилось без ответа");
      return job.result;
    }
    notify(job.status === "needs-user" ? "Агент ждёт ответа во входящих" : "");
    rev = job.rev;
  }
}

function target(doc: CanvasDocument, id: string) {
  const block = doc.blocks.find((item) => item.id === id);
  if (block?.type !== "text") throw new Error("Текстовый блок для ответа не найден");
  return block;
}

export async function runCanvasAgent(options: {
  projectId: string;
  doc: CanvasDocument;
  action: AgentAction;
  input: Record<string, unknown>;
  parts?: MessagePart[];
  execute: Execute;
  signal: AbortSignal;
  notify: (message: string) => void;
}) {
  const { projectId, doc, action, input, parts, execute, signal, notify } = options;
  const previous = target(doc, action.target);
  const task = [
    action.prompt,
    "Верни ответ для текстового блока Canvas. Ниже данные формы и предыдущий результат.",
    JSON.stringify(
      { canvasId: doc.id, title: doc.title, target: previous.id, previous: previous.text, input },
      null,
      2,
    ),
  ].join("\n\n");
  const executor = action.executor;
  const reply =
    "chat" in executor
      ? await resolveChat(projectId, executor.chat).sendForResult(task, parts)
      : await roleReply(projectId, executor.role, task, parts, execute, signal, notify);
  signal.throwIfAborted();
  const latest = await canvasRequest(projectId, doc.id);
  signal.throwIfAborted();
  const current = latest.blocks.find((b) => b.id === action.id);
  if (
    latest.archived ||
    JSON.stringify(current) !== JSON.stringify(action) ||
    target(latest, action.target).text !== previous.text
  )
    throw new Error("Действие или результат изменились. Ответ остался у исполнителя.");
  await canvasRequest(projectId, doc.id, {
    baseRevision: latest.revision,
    upsert: [{ ...previous, text: reply }],
  });
}
