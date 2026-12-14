import { CanvasTab, CanvasCatalog } from "../../canvas/index.ts";
import type { TabViews, TabHost } from "./tab-views.ts";
const executor = (host: TabHost) => (id: string, args?: unknown) =>
  host.executeCommand?.(id, args) ?? Promise.reject(new Error("Команды редактора недоступны"));
export const canvasViews: TabViews = {
  canvases: {
    component: CanvasCatalog,
    scroll: true,
    keepAlive: true,
    ownKeys: true,
    props: (_, host) => ({
      projectId: host.projectId,
      execute: executor(host),
    }),
  },
  canvas: {
    component: CanvasTab,
    scroll: true,
    keepAlive: true,
    props: (tab, host) => ({
      projectId: host.projectId,
      execute: executor(host),
      canvasId: tab.params?.canvasId,
      onTitle: (title: string) => {
        tab.path = title;
        tab.params = { ...tab.params, title };
      },
    }),
  },
};
