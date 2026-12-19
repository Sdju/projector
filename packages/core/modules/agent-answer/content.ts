import type { AgentTask, AgentTaskPatch } from "../agent-task/index.ts";
import type { JudgeDecision, JudgeVerdict } from "../agent-judge/index.ts";

/** A decision Judge made or the user made after its card, kept in the answer's work block. */
export interface JudgeNote {
  tool: string;
  title?: string;
  verdict: JudgeVerdict;
  decision: JudgeDecision;
  at: number;
}
export interface AgentToolChip {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  /** What the agent passed to the tool. */
  input?: string;
  /** The result once it arrives (the input while the tool is still running). */
  detail: string;
  /** The kind of action the agent named (ACP: read, edit, execute, search, fetch…). */
  kind?: string;
  /** Host- or plugin-provided label; wins over the built-in name table. */
  label?: string;
  /** Paths the call named when the input does not. */
  paths?: string[];
  /** Output the call has streamed so far, while it is still running. */
  output?: string;
  /** The call of a subagent (`Task`) this call was made inside of. */
  parent?: string;
  /** When the call started and ended (ms since the epoch), for showing how long it took. */
  startedAt?: number;
  endedAt?: number;
}

/** What the agent told the user aside from the answer: a warning about its setup, say. */
export interface AgentNotice {
  severity: "info" | "warning" | "error";
  title: string;
  description?: string;
  /** The agent that sent it, as the chat names it. */
  source?: string;
}

/** The answer in the order it happened: text and tool calls interleave. */
export type AgentPart =
  | { type: "text"; text: string }
  | { type: "tool"; id: string }
  /** A message the user added while the answer was being written. */
  | { type: "note"; text: string }
  /** Shown in the answer but never sent back to the agent as part of it. */
  | ({ type: "notice" } & AgentNotice)
  /** What the agent reasoned before answering; kept apart from the answer text. */
  | { type: "thought"; text: string }
  /** An action the judge allowed without asking; shown in the work block. */
  | ({ type: "judge" } & JudgeNote);

export interface AnswerContent {
  text: string;
  tools: AgentToolChip[];
  parts?: AgentPart[];
  tasks?: AgentTask[];
  run?: string;
}
export type AnswerEvent =
  | { event: "judge"; data: JudgeNote }
  | { event: "input"; data: { text: string; inputId?: string } }
  | { event: "notice"; data: AgentNotice }
  | { event: "text"; data: { text: string } }
  | {
      event: "tool";
      data: {
        id: string;
        name: string;
        input: unknown;
        kind?: string;
        label?: string;
        paths?: string[];
        parent?: string;
      };
    }
  | { event: "tool-output"; data: { id: string; chunk: string } }
  | { event: "tool-result"; data: { id: string; name: string; output?: unknown; error?: string } }
  | { event: "task"; data: AgentTaskPatch }
  | { event: "thought"; data: { text: string } }
  | { event: "done"; data: { text: string; stopped?: "steps" | "loop" | "tokens" | "time" } };
