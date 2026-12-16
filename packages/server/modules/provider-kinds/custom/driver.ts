import type { ProviderKindDriver } from "../../providers/index.ts";
import { standardChatModel } from "../_/index.ts";

/** Generic OpenAI-compatible kind: no URL matching, no special protocol or balance. */
export const customProviderDriver: ProviderKindDriver = {
  kind: "custom",
  auth: "key",
  thinkingStyle: "none",
  createModel: (provider, modelId) => standardChatModel(provider, modelId),
};
