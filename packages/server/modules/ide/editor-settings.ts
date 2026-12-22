import {
  defaultEditorTheme,
  isEditorTheme,
} from "@ai-projector/core/modules/editor-themes/index.ts";
import { settingsSection } from "../settings-store/index.ts";

const section = settingsSection("editor", (raw) => {
  const data = raw as { theme?: unknown } | null;
  return { theme: isEditorTheme(data?.theme) ? data.theme : defaultEditorTheme };
});

export const readEditorSettings = section.read;

export async function writeEditorSettings(theme: unknown) {
  if (!isEditorTheme(theme)) throw new Error("Неизвестная тема редактора");
  return section.set({ theme });
}
