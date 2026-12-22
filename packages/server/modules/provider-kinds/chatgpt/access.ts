import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, readNetworkMode } from "@ai-projector/core/modules/app-paths/index.ts";
import { getRequestOrigin } from "../../access/index.ts";
import { createJsonStore } from "../../atomic-files/index.ts";
import { HttpError } from "../../http/index.ts";
import { activeHubIdentity } from "../../hub/index.ts";

type HubIdentity = NonNullable<ReturnType<typeof activeHubIdentity>>;
type PersonalAccess = { lan?: boolean; hub?: HubIdentity };

const path = () => join(dataDir(), "chatgpt-personal-access.json");

function readAccess(file = path()): PersonalAccess {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT")
      return {};
    throw error;
  }
}

export function chatgptPersonalAccess() {
  const saved = readAccess();
  const hub = activeHubIdentity();
  return {
    lan: saved.lan === true,
    hub: !!hub && saved.hub?.url === hub.url && saved.hub?.deviceId === hub.deviceId,
    activeHub: hub ?? null,
  };
}

const accessStore = createJsonStore<PersonalAccess>({
  file: path,
  empty: () => ({}),
  parse: (value) =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as PersonalAccess) : {},
  serialize: (state) => JSON.stringify(state),
  writeOptions: { ownerOnly: true },
});

export async function setChatgptPersonalAccess(
  channel: "lan" | "hub",
  allowed: boolean,
  expectedHub?: HubIdentity,
) {
  if (getRequestOrigin() !== "local")
    throw new HttpError(403, "Подтвердить личный доступ можно только с локальной машины");
  await accessStore.update((saved) => {
    if (channel === "lan") saved.lan = allowed;
    else if (!allowed) delete saved.hub;
    else {
      const hub = activeHubIdentity();
      if (!hub || hub.url !== expectedHub?.url || hub.deviceId !== expectedHub.deviceId)
        throw new HttpError(
          409,
          "Активный Hub изменился. Обновите настройки и подтвердите доступ снова",
        );
      saved.hub = hub;
    }
  });
  return chatgptPersonalAccess();
}

/** A client on any exposed channel can continue an existing chat or job. */
export function assertChatgptUse(): void {
  const state = chatgptPersonalAccess();
  const lanEnabled = readNetworkMode() === "lan";
  const origin = getRequestOrigin();
  if (
    (lanEnabled && !state.lan) ||
    (state.activeHub && !state.hub) ||
    !(origin === "local" || (origin === "lan" && lanEnabled) || (origin === "hub" && state.hub))
  )
    throw new HttpError(
      403,
      "Подписка ChatGPT доступна только владельцу. Подтвердите личный доступ для включённых LAN и Hub в настройках провайдера на компьютере с Projector",
    );
}
