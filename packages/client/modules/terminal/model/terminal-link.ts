import type { TerminalSession } from "@ai-projector/core/modules/terminal/index.ts";
import { openExternalLink } from "../../../common/utilities/open-external-link.ts";
import { terminalRequest } from "../lib/api.ts";
import type { TerminalLink } from "../lib/links.ts";

export function createTerminalLinkOpener(options: {
  projectId: string;
  sessionId: string;
  session: () => TerminalSession;
  destroyed: () => boolean;
  onOpen: (file: { path: string; external: boolean }, link: TerminalLink) => void;
  onError: (message: string) => void;
  clearError: () => void;
}) {
  let linkGeneration = 0;
  return async function openTerminalLink(link: TerminalLink): Promise<void> {
    if (link.web) {
      openExternalLink(link.path);
      return;
    }
    const session = options.session();
    if (session.docker) {
      options.onError("Пути Docker-терминала не сопоставлены с файлами хоста");
      return;
    }
    const current = ++linkGeneration;
    options.clearError();
    try {
      const file = await terminalRequest<{ path: string; external: boolean }>(
        options.projectId,
        `/${encodeURIComponent(options.sessionId)}?${new URLSearchParams({ link: link.path })}`,
      );
      if (!options.destroyed() && current === linkGeneration) options.onOpen(file, link);
    } catch (err) {
      if (!options.destroyed() && current === linkGeneration)
        options.onError(
          err instanceof Error ? err.message : "Не удалось открыть файл из терминала",
        );
    }
  };
}
