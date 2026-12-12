interface WorkflowCanvasDocument {
  id: string;
  title: string;
  revision: number;
  blocks: Array<{ id: string; type: string; [key: string]: unknown }>;
}
export interface WorkflowCanvas {
  readonly id: string;
  readonly blockId: string;
  read(): WorkflowCanvasDocument;
  patch(change: {
    baseRevision: number;
    upsert?: WorkflowCanvasDocument["blocks"];
    remove?: string[];
    order?: string[];
  }): WorkflowCanvasDocument;
}
