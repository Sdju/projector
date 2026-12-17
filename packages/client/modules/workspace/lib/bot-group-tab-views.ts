import { BotGroupChat } from "../../agent-bots/index.ts";
import type { TabViews } from "./tab-views.ts";

export const botGroupTabViews: TabViews = {
  "bot-group": {
    component: BotGroupChat,
    keepAlive: true,
    ownKeys: true,
    props: (tab, host) => ({
      groupId: typeof tab.params?.groupId === "string" ? tab.params.groupId : "",
      projectId: host.projectId,
      executeCommand: host.executeCommand
        ? (id: string, args?: unknown) => host.executeCommand!(id, args)
        : undefined,
      onTitle: (title: string) => {
        tab.path = title;
        tab.params = { ...tab.params, title };
      },
      onDeleted: () => {
        host.closeTab?.(tab.key);
      },
    }),
  },
};
