import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { BotItem } from "@ai-projector/core/modules/agent-bot/index.ts";
import type {
  AgentBackendId,
  AgentJobStatus,
  AgentJobView,
  AgentRunPending,
} from "../../../../agent-core/index.ts";

export type InboxCategory = "attention" | "working" | "finished";
export type InboxPending = AgentRunPending;

/** One Projector instance: this page's device or a connected device of the Hub. */
export interface InboxSource {
  id: string;
  name: string;
  /** API prefix of another device (`/api/devices/<id>`); empty for this page's device. */
  base: string;
  current: boolean;
}

export interface InboxProject {
  id: string;
  name: string;
  path: string;
}

export interface InboxItem {
  /** Stable across refreshes: source, kind and id. */
  key: string;
  kind: "job" | "run" | "item";
  id: string;
  /** The bot owning a needs-user item; opening it goes to that bot's Home Chat. */
  botId?: string;
  /** The obligation behind a bot-item row, with its question and comments. */
  item?: BotItem;
  sourceId: string;
  sourceName: string;
  sourceBase: string;
  projectId: string;
  projectPath?: string;
  projectName: string;
  backend: AgentBackendId;
  agent: string;
  topic: string;
  status: AgentJobStatus;
  category: InboxCategory;
  pending: InboxPending[];
  error?: string;
  /** Safe class, code and reset time, when the source reported them. */
  failure?: AgentFailure;
  resultPreview?: string;
  awaitingReply?: boolean;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  chat?: string;
  /** The full background job, so the panel can show and answer its requests. */
  job?: AgentJobView;
}

export interface InboxGroup {
  key: string;
  sourceId: string;
  sourceName: string;
  projectId: string;
  projectName: string;
  projectPath?: string;
  items: InboxItem[];
  attention: number;
  working: number;
  finished: number;
}

export interface InboxNotice {
  key: string;
  title: string;
  body: string;
  href?: string;
}
