import { insertChip } from "./chips.ts";
import { watch, type Ref } from "vue";
import type { EditorView } from "@codemirror/view";
import {
  isFileDrag,
  isProjectorDrag,
  pathsFromDataTransfer,
  readDrop,
  readProjectorDrag,
  type DropSource,
} from "../../path-drop/index.ts";
import { uploadAttachment, chipText, type MessageChip } from "../../agent-core/index.ts";
import { workspaceRequest } from "../../workspace-api/index.ts";
import { insertDropped } from "./editing.ts";
import { importDroppedEntries } from "./drop-import.ts";

/** Drop, paste and upload of files, folders and pictures into the composer. */
export function useComposerDrop(options: {
  projectId: () => string | undefined;
  view: Ref<EditorView | undefined>;
  onFail: (message: string) => void;
}) {
  // The project folder, to show dropped absolute paths relative to it.
  let root = "";
  // Drop events (especially WebKit) often report (0,0) and contenteditable
  // may move the caret to the start while dragging. Keep the last typing caret.
  let caret = 0;
  let dragging = false;

  function rememberCaret() {
    const target = options.view.value;
    // Ignore selection changes while unfocused: blur/dragover can move the
    // contenteditable caret to 0 without the user having moved it.
    if (!target || dragging || !target.hasFocus) return;
    caret = target.state.selection.main.head;
  }

  function beginDrag() {
    rememberCaret();
    dragging = true;
  }

  function endDrag() {
    dragging = false;
  }

  function dropAt(target: EditorView, at?: number) {
    return Math.min(at ?? caret, target.state.doc.length);
  }

  async function loadRoot(projectId: string | undefined) {
    root = "";
    if (!projectId) return;
    try {
      const loaded = (await workspaceRequest(projectId, "root")).root;
      if (options.projectId() === projectId) root = loaded;
    } catch {
      if (options.projectId() === projectId) root = "";
    }
  }
  watch(options.projectId, (projectId) => void loadRoot(projectId), { immediate: true });

  function chipForPath(path: string): MessageChip {
    const inside = root && path.startsWith(`${root}/`);
    return { type: "file", path: inside ? path.slice(root.length + 1) : path };
  }

  function droppedChips(data: DataTransfer): MessageChip[] {
    const projectId = options.projectId();
    const entry = readProjectorDrag(data);
    if (entry) {
      if (entry.projectId !== projectId) return [];
      return entry.paths.map((path): MessageChip => ({ type: "file", path }));
    }
    return pathsFromDataTransfer(data).map(chipForPath);
  }

  /** Uploads pasted or dropped files and puts each in as a chip where the cursor or drop was. */
  async function attachFiles(files: File[], at?: number) {
    const target = options.view.value;
    if (!target) return;
    let position = dropAt(target, at);
    for (const file of files) {
      try {
        const chip = await uploadAttachment(file);
        const head = Math.min(position, target.state.doc.length);
        insertChip(target, head, head, chip);
        position = head + chipText(chip).length + 1;
      } catch (error) {
        options.onFail(error instanceof Error ? error.message : "Не удалось загрузить файл");
      }
    }
    target.focus();
  }

  const imagesOf = (data: DataTransfer | null) =>
    [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

  function pasteImages(data: DataTransfer | null): boolean {
    const images = imagesOf(data);
    if (!images.length) return false;
    void attachFiles(images);
    return true;
  }

  function acceptsDrag(data: DataTransfer | null): data is DataTransfer {
    return !!data && (isFileDrag(data) || isProjectorDrag(data));
  }

  /** Папку нельзя вложить одним файлом: кладём её дерево в проект и ссылаемся как на `@path`. */
  async function importDropped(source: DropSource, at: number) {
    const target = options.view.value;
    const projectId = options.projectId();
    if (!target) return;
    if (!projectId) {
      options.onFail("Папку можно добавить только в проект");
      return;
    }
    try {
      const entries = source.kind === "files" ? await source.entries : [];
      const chips = await importDroppedEntries(projectId, entries);
      if (options.view.value !== target || projectId !== options.projectId() || !chips.length)
        return;
      insertDropped(target, chips, Math.min(at, target.state.doc.length));
      target.focus();
    } catch (error) {
      options.onFail(error instanceof Error ? error.message : "Не удалось добавить файлы");
    }
  }

  /** Puts dropped files, folders and images in as chips; false when there was nothing to take. */
  function dropData(data: DataTransfer, at?: number): boolean {
    const target = options.view.value;
    if (!target) {
      dragging = false;
      return false;
    }
    const position = dropAt(target, at);
    dragging = false;
    const chips = droppedChips(data);
    if (chips.length) {
      insertDropped(target, chips, position);
      target.focus();
      return true;
    }
    const files = [...data.files];
    const roots = [...data.items].filter((item) => item.kind === "file");
    const directories = roots.some((item) => item.webkitGetAsEntry?.()?.isDirectory);
    if (directories) {
      void importDropped(readDrop(data), position);
      return true;
    }
    if (!files.length) return false;
    // The browser gave no path to a desktop file: attach its contents to the chat.
    void attachFiles(files, position);
    return true;
  }

  return { acceptsDrag, dropData, pasteImages, attachFiles, rememberCaret, beginDrag, endDrag };
}
