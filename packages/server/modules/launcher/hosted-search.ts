import type { GitHostSearchHit } from "@ai-projector/core/modules/git-hosts/index.ts";
import type { LaunchItem } from "@ai-projector/core/modules/launcher/index.ts";
import type { GitHostAdapter } from "../git-host-contract/index.ts";

/** Search results of a hosted code host (`gh:` / `gl:`): wording and route come from its adapter. */
export async function searchHosted(
  host: GitHostAdapter,
  query: string,
): Promise<{ items: LaunchItem[]; warning?: string }> {
  try {
    const hits: GitHostSearchHit[] = await host.search(query);
    return {
      items: hits.map((repo): LaunchItem => ({
        id: `${host.itemPrefix}${repo.instance ? `${repo.instance}/` : ""}${repo.fullName}`,
        name: repo.fullName,
        kind: host.id,
        description: `${repo.private ? "приватный · " : ""}${repo.description || host.noun}`,
        route: host.routeHit(repo),
        keywords: "",
        actions: [{ id: "open", title: host.actionTitle }],
      })),
      warning: hits.length ? undefined : "Ничего не найдено",
    };
  } catch (error) {
    return { items: [], warning: error instanceof Error ? error.message : "Сервис недоступен" };
  }
}
