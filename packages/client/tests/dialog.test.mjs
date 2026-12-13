import { afterEach, expect, test } from "vite-plus/test";
import {
  chooseDialog,
  confirmDialog,
  dialogQueue,
  promptDialog,
  resolveDialog,
} from "../common/utilities/dialog.ts";
import { formatCommandArgs } from "../modules/ide/command-bridge.ts";

afterEach(() => {
  while (dialogQueue.value.length) resolveDialog(dialogQueue.value[0].id, null);
});

test("confirmDialog resolves true on confirm and false on cancel", async () => {
  const first = confirmDialog({ title: "Удалить?" });
  expect(dialogQueue.value).toHaveLength(1);
  resolveDialog(dialogQueue.value[0].id, "confirm");
  expect(await first).toBe(true);
  expect(dialogQueue.value).toHaveLength(0);

  const second = confirmDialog({ title: "Удалить?" });
  resolveDialog(dialogQueue.value[0].id, null);
  expect(await second).toBe(false);
});

test("chooseDialog returns extra action id and preserves FIFO queue order", async () => {
  const first = chooseDialog({
    title: "Команда 1",
    extraActions: [{ id: "always", label: "Всегда" }],
  });
  const second = promptDialog({ title: "Пароль", inputType: "password" });
  expect(dialogQueue.value.map((item) => item.options.title)).toEqual(["Команда 1", "Пароль"]);

  resolveDialog(dialogQueue.value[0].id, "always");
  expect(await first).toBe("always");
  expect(dialogQueue.value).toHaveLength(1);

  resolveDialog(dialogQueue.value[0].id, "secret-123");
  expect(await second).toBe("secret-123");
  expect(dialogQueue.value).toHaveLength(0);
});

test("AbortSignal removes a queued dialog and resolves to cancelled", async () => {
  const controller = new AbortController();
  const pending = chooseDialog({ title: "Запрос", signal: controller.signal });
  expect(dialogQueue.value).toHaveLength(1);

  controller.abort();
  expect(await pending).toBeNull();
  expect(dialogQueue.value).toHaveLength(0);

  const alreadyAborted = await confirmDialog({ title: "Уже отменён", signal: controller.signal });
  expect(alreadyAborted).toBe(false);
  expect(dialogQueue.value).toHaveLength(0);
});

test("formatCommandArgs builds structured details for multiple arguments", () => {
  const result = formatCommandArgs(
    {
      path: "packages/core",
      staged: true,
      count: 3,
      files: ["a.ts", "b.ts"],
      message: "строка 1\nстрока 2",
      nested: { deep: true },
      omitted: undefined,
    },
    {
      path: "Путь к файлу или папке",
      staged: "Учитывать индекс",
    },
  );
  expect(result.code).toBeUndefined();
  expect(result.details).toEqual([
    { label: "path", hint: "Путь к файлу или папке", value: "packages/core", mono: true },
    { label: "staged", hint: "Учитывать индекс", value: "да" },
    { label: "count", hint: undefined, value: "3", mono: true },
    { label: "files", hint: undefined, value: "", tags: ["a.ts", "b.ts"], mono: true },
    { label: "message", hint: undefined, value: "строка 1\nстрока 2", multiline: true },
    { label: "nested", hint: undefined, value: '{\n  "deep": true\n}', multiline: true },
  ]);
});

test("formatCommandArgs handles empty and non-object arguments", () => {
  expect(formatCommandArgs(undefined)).toEqual({ details: [] });
  expect(formatCommandArgs(null)).toEqual({ details: [] });
  expect(formatCommandArgs(["one", "two"])).toEqual({
    details: [],
    code: '[\n  "one",\n  "two"\n]',
  });
});
