import { featureSettings, setFeatureAgent } from "../../modules/agent-features/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

/** Optional abilities of the chat agents: which feature is on for which agent. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/features",
    handler: () => featureSettings(),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/agent/features",
    body: true,
    handler: ({ body }) => {
      const feature = asString(body.feature);
      const agent = asString(body.agent);
      if (!feature) throw new HttpError(400, "Укажите feature");
      if (!agent) throw new HttpError(400, "Укажите agent");
      if (typeof body.enabled !== "boolean")
        throw new HttpError(400, "enabled должен быть boolean");
      return setFeatureAgent(feature, agent, body.enabled);
    },
  }),
];
