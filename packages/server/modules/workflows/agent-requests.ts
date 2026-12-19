import type {
  WorkflowAgentOptions,
  WorkflowAgentPermissionRequest,
  WorkflowAgentQuestionRequest,
} from "@ai-projector/core/modules/workflows/index.ts";
import { answerJob, type AgentJob, type JobPending } from "../agent/index.ts";
import type { createCanvasTask } from "./canvas-task.ts";

export async function handlePendingCard(
  jobId: string,
  card: JobPending,
  options: WorkflowAgentOptions,
  task?: ReturnType<typeof createCanvasTask>,
): Promise<AgentJob | undefined> {
  const request = task?.requests.getStore();
  const answer = (value: Parameters<typeof answerJob>[1]) => {
    if (
      task &&
      (request?.answer === undefined ||
        (card.kind === "permission" &&
          (value.always || value.allow !== (request.answer === "yes"))))
    )
      throw new Error("Требуется ответ с Canvas");
    return answerJob(jobId, value, task?.binding.runId);
  };
  if (card.kind === "question") {
    const handler = options.onQuestion;
    if (!handler || handler === "user") return undefined;
    if (handler === "skip") {
      return answer({ request: card.id, answers: null });
    }
    const req: WorkflowAgentQuestionRequest = {
      id: card.id,
      title: card.title,
      questions: card.questions ?? [],
      ...(card.custom !== undefined ? { custom: card.custom } : {}),
    };
    const decision = await handler(req);
    if (decision === undefined) return undefined;
    if (decision === null) {
      return answer({ request: card.id, answers: null });
    }
    if (typeof decision === "string") {
      return answer({ request: card.id, text: decision });
    }
    return answer({ request: card.id, answers: decision.answers });
  }

  if (card.kind === "permission") {
    const handler = options.onPermission;
    if (!handler || handler === "user") return undefined;
    if (handler === "allow") {
      return answer({ request: card.id, allow: true });
    }
    if (handler === "deny") {
      return answer({ request: card.id, allow: false });
    }
    const req: WorkflowAgentPermissionRequest = {
      id: card.id,
      title: card.title,
      ...(card.tool ? { tool: card.tool } : {}),
      ...(card.detail ? { detail: card.detail } : {}),
      ...(card.persistent !== undefined ? { persistent: card.persistent } : {}),
      ...(card.judge !== undefined ? { judge: card.judge } : {}),
    };
    const decision = await handler(req);
    if (decision === undefined) return undefined;
    if (typeof decision === "boolean") {
      return answer({ request: card.id, allow: decision });
    }
    return answer({
      request: card.id,
      allow: decision.allow,
      always: decision.always,
    });
  }

  return undefined;
}
