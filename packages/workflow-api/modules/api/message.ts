export type WorkflowMessagePart =
  | { type: "text"; text: string }
  | { type: "file"; path: string; directory?: boolean; range?: { from: number; to: number } }
  | { type: "image"; id: string; name: string; mime: string }
  | { type: "command"; name: string };
