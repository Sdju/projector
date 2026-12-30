import {
  mcpServerConfigs,
  readUserMcp,
  writeUserMcp,
} from "../../modules/agents/projector/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

/** MCP servers of the Projector agent: `GET` the user's list and what the project adds, `PUT` saves the list. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/mcp",
    project: "optional-input",
    handler: async ({ url, project }) => {
      const cwd = project ? project.path : url.searchParams.get("path") || undefined;
      const servers = (await mcpServerConfigs(cwd)).map((item) => ({
        name: item.name,
        source: item.source,
        kind: "command" in item ? "stdio" : item.sse ? "sse" : "http",
      }));
      return { text: await readUserMcp(), servers };
    },
  }),
  defineRoute({
    method: "PUT",
    path: "/api/agent/mcp",
    body: true,
    handler: async ({ body }) => {
      await writeUserMcp(asString(body.text));
      return { ok: true };
    },
  }),
];
