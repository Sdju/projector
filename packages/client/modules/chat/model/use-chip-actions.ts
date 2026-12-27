import { ref, type InjectionKey } from "vue";
import { isLocalPath } from "../../../common/utilities/file-path.ts";
import { openChatChip } from "../lib/open-chip.ts";
import type { MessageChip } from "../../agent-core/index.ts";

/** Provided by a surface (such as Canvas) so nested rich inputs can open clicked chips. */
export const chatChipOpenKey: InjectionKey<(chip: MessageChip) => void> = Symbol("chat-chip-open");

interface ChatApi {
  executeCommand(
    command: string,
    args: {
      path: string;
      directory: boolean;
      external?: boolean;
      line?: number;
      endLine?: number;
    },
    options: { scope: string },
  ): Promise<unknown>;
}

/** What a click on a chat chip does: a file opens in the editor, a picture in the shared viewer. */
export function useChipActions(
  projectId: string | (() => string),
  api: ChatApi,
  fail: (message: string) => void,
) {
  const image = ref<{ src: string; alt: string }>();
  const currentProject = () => (typeof projectId === "function" ? projectId() : projectId);
  const open = (chip: MessageChip) =>
    openChatChip(chip, {
      openFile: (path, directory, range) =>
        api.executeCommand(
          "ide.editor.path.open",
          {
            path,
            directory,
            // An attachment or another file outside the project opens read-only from disk.
            ...(directory || !isLocalPath(path) ? {} : { external: true }),
            ...(range ? { line: range.from, endLine: range.to } : {}),
          },
          { scope: `editor:${currentProject()}` },
        ),
      openImage: (src, alt) => (image.value = { src, alt }),
      fail,
    });
  return { open, image };
}
