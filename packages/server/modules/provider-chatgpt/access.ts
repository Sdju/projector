import { readNetworkMode } from "@ai-projector/core/modules/app-paths/index.ts";
import { isLocalOperation } from "../access/index.ts";
import { HttpError } from "../http/index.ts";
import { hasActiveHubConnection } from "../hub/index.ts";

/** A shared server permits other clients to continue an existing chat or job. */
export function assertChatgptLocalUse(): void {
  if (!isLocalOperation() || readNetworkMode() !== "local" || hasActiveHubConnection())
    throw new HttpError(
      403,
      "Подписка ChatGPT доступна в локальном режиме Projector без активного Hub",
    );
}
