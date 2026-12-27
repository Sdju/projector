import { expect, test } from "vite-plus/test";
import { EditorState } from "@codemirror/state";
import { chipExtensions, contentOf, putChip } from "../modules/chat/lib/chips.ts";
import { resolveExternalParts, singleLineFilter } from "../modules/chat/lib/editing.ts";
import { openChatChip } from "../modules/chat/lib/open-chip.ts";
import { chipText } from "../modules/agent-core/lib/message-parts.ts";
import { useChipActions } from "../modules/chat/model/use-chip-actions.ts";

const imageChip = { type: "image", id: "pic 1", name: "Снимок.png", mime: "image/png" };

function actions() {
  const opened = { files: [], images: [], errors: [] };
  return {
    opened,
    actions: {
      openFile: (path, directory, range) => {
        opened.files.push({ path, directory, ...(range ? { range } : {}) });
        return Promise.resolve();
      },
      openImage: (src, alt) => opened.images.push({ src, alt }),
      fail: (message) => opened.errors.push(message),
    },
  };
}

test("an image chip opens the picture in the chat viewer instead of a new tab", () => {
  const { opened, actions: chipActions } = actions();
  openChatChip(imageChip, chipActions);
  expect(opened.images).toEqual([{ src: "/api/agent/attachments/pic%201", alt: "Снимок.png" }]);
  expect(opened.files).toEqual([]);
});

test("a chat image chip is shown by the same viewer the chat uses", () => {
  const { open, image } = useChipActions(
    "p",
    { executeCommand: () => Promise.resolve() },
    () => {},
  );
  open(imageChip);
  expect(image.value).toEqual({ src: "/api/agent/attachments/pic%201", alt: "Снимок.png" });
});

test("a file chip still opens its file in the editor", async () => {
  const { opened, actions: chipActions } = actions();
  openChatChip({ type: "file", path: "src/app.ts" }, chipActions);
  await Promise.resolve();
  expect(opened.files).toEqual([{ path: "src/app.ts", directory: false }]);
  expect(opened.images).toEqual([]);
});

test("a range chip opens its file at the same lines", async () => {
  const { opened, actions: chipActions } = actions();
  openChatChip({ type: "file", path: "src/app.ts", range: { from: 12, to: 34 } }, chipActions);
  await Promise.resolve();
  expect(opened.files).toEqual([
    { path: "src/app.ts", directory: false, range: { from: 12, to: 34 } },
  ]);
});

test("the plain text of a range chip names the file and its lines", () => {
  expect(chipText({ type: "file", path: "src/app.ts", range: { from: 12, to: 34 } })).toBe(
    "@src/app.ts:12-34",
  );
  expect(chipText({ type: "file", path: "docs/Мой файл.md", range: { from: 3, to: 3 } })).toBe(
    '@"docs/Мой файл.md":3-3',
  );
});

test("an attached file outside the project opens read-only from disk", async () => {
  const opened = [];
  const { open } = useChipActions(
    "p",
    {
      executeCommand: (_command, args) => {
        opened.push(args);
        return Promise.resolve();
      },
    },
    () => {},
  );
  open({ type: "file", path: "C:\\data\\projector\\attachments\\abcdef\\заметка.txt" });
  await Promise.resolve();
  expect(opened).toEqual([
    {
      path: "C:\\data\\projector\\attachments\\abcdef\\заметка.txt",
      directory: false,
      external: true,
    },
  ]);
});

test("the plain text of an attached file quotes its absolute path when it has spaces", () => {
  expect(chipText({ type: "file", path: "C:\\Мои файлы\\заметка.txt" })).toBe(
    '@"C:\\Мои файлы\\заметка.txt"',
  );
});

test("singleLineFilter flattens newlines without destroying existing chips", () => {
  const chip = { type: "file", path: "src/app.ts" };
  const token = chipText(chip);
  let state = EditorState.create({
    doc: `${token} `,
    extensions: [chipExtensions, singleLineFilter(() => false)],
  });
  state = state.update({ effects: putChip.of({ from: 0, to: token.length, chip }) }).state;
  const end = state.doc.length;
  state = state.update({
    changes: { from: end, to: end, insert: "строка 1\r\nстрока 2\rстрока 3\nконец" },
    selection: { anchor: end },
  }).state;
  expect(state.doc.toString()).toBe("@src/app.ts строка 1 строка 2 строка 3 конец");
  expect(contentOf(state)).toEqual([
    chip,
    { type: "text", text: " строка 1 строка 2 строка 3 конец" },
  ]);
});

test("singleLineFilter remaps putChip effects in the same transaction", () => {
  const chip = { type: "file", path: "src/app.ts" };
  const token = chipText(chip);
  const text = `a\nb ${token}`;
  let state = EditorState.create({
    doc: "",
    extensions: [chipExtensions, singleLineFilter(() => false)],
  });
  const chipFrom = text.indexOf(token);
  state = state.update({
    changes: { from: 0, to: 0, insert: text },
    effects: putChip.of({ from: chipFrom, to: chipFrom + token.length, chip }),
    selection: { anchor: text.length },
  }).state;
  expect(state.doc.toString()).toBe(`a b ${token}`);
  expect(contentOf(state)).toEqual([{ type: "text", text: "a b " }, chip]);
});

test("useChipActions tracks reactive projectId getters", async () => {
  let current = "proj-1";
  const scopes = [];
  const { open } = useChipActions(
    () => current,
    {
      executeCommand: (_command, _args, options) => {
        scopes.push(options.scope);
        return Promise.resolve();
      },
    },
    () => {},
  );
  open({ type: "file", path: "a.ts" });
  current = "proj-2";
  open({ type: "file", path: "b.ts" });
  await Promise.resolve();
  expect(scopes).toEqual(["editor:proj-1", "editor:proj-2"]);
});

test("resolveExternalParts syncs cleared, full, and chip-only external parts without stale leaks", () => {
  const file = { type: "file", path: "src/app.ts" };
  const img = { type: "image", id: "0123456789abcdef", name: "shot.png", mime: "image/png" };
  const full = [{ type: "text", text: "Проверь " }, file, { type: "text", text: " и " }, img];

  // Clearing parts strips chips back to plain text.
  expect(resolveExternalParts(full, [], "Проверь @src/app.ts и [shot.png]")).toEqual([
    { type: "text", text: "Проверь @src/app.ts и [shot.png]" },
  ]);
  expect(resolveExternalParts([{ type: "text", text: "plain" }], [], "plain")).toBeUndefined();

  // Equal parts produce no redundant update.
  expect(resolveExternalParts(full, full, "Проверь @src/app.ts и [shot.png]")).toBeUndefined();

  // Full parts matching the draft restore chips into a plain-text editor.
  expect(
    resolveExternalParts(
      [{ type: "text", text: "Проверь @src/app.ts и [shot.png]" }],
      full,
      "Проверь @src/app.ts и [shot.png]",
    ),
  ).toEqual(full);

  // Chip-only lists matching tokens in the draft compose inline chips.
  expect(
    resolveExternalParts(
      [{ type: "text", text: "Проверь @src/app.ts и [shot.png]" }],
      [file, img],
      "Проверь @src/app.ts и [shot.png]",
    ),
  ).toEqual(full);

  // Unrelated stale parts do not overwrite the draft.
  expect(
    resolveExternalParts([{ type: "text", text: "Другой текст" }], full, "Другой текст"),
  ).toBeUndefined();
});
