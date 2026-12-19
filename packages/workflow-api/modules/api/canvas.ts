interface WorkflowCanvasDocument {
  id: string;
  title: string;
  revision: number;
  blocks: Array<{ id: string; type: string; [key: string]: unknown }>;
  script?: string;
  data?: Record<string, unknown>;
}
export interface WorkflowCanvas {
  readonly id: string;
  readonly blockId: string;
  readonly exclusive?: boolean;
  read(): WorkflowCanvasDocument;
  patch(change: {
    baseRevision: number;
    upsert?: WorkflowCanvasDocument["blocks"];
    remove?: string[];
    order?: string[];
    script?: string | null;
    setData?: Record<string, unknown>;
    removeData?: string[];
  }): WorkflowCanvasDocument;
}
