import {
  builtinAppearance,
  isAppearanceChoice,
  isBuiltinAppearance,
  mergeAppearanceFonts,
  normalizeAppearance,
  type AppearanceChoice,
  type AppearanceSettings,
} from "@ai-projector/core/modules/appearance/index.ts";
import {
  normalizeThemePatch,
  resolveThemeValues,
  type AvailableTheme,
  type ThemeSetting,
  type ThemeValues,
} from "@ai-projector/core/modules/plugins/index.ts";
import { settingsSection } from "../settings-store/index.ts";
import { importWallpaper } from "./wallpaper.ts";
export { discoverUserThemes, findUserTheme, userThemesDirectory } from "./user-themes.ts";
export { importWallpaper, saveWallpaper, sendWallpaper } from "./wallpaper.ts";

const appearanceSection = settingsSection("appearance", normalizeAppearance);

export const readAppearance = appearanceSection.read;

export async function readAppearanceChoice(): Promise<AppearanceChoice> {
  return (await readAppearance()).choice;
}

/**
 * Partial update of appearance settings, with nested values merged per key.
 */
export async function writeAppearance(
  patch: { choice?: unknown; fonts?: unknown; themeSettings?: unknown },
  externalThemes?: readonly Pick<AvailableTheme, "id" | "settings">[],
): Promise<AppearanceSettings> {
  const choice = patch.choice;
  if (choice !== undefined) {
    if (!isAppearanceChoice(choice)) throw new Error("Неизвестная цветовая схема");
    if (
      !isBuiltinAppearance(choice) &&
      externalThemes &&
      !externalThemes.some((theme) => theme.id === choice)
    )
      throw new Error("Внешняя цветовая схема недоступна");
  }
  // Скачиваем обои до захвата очереди settings.json. Под блокировкой применяем только переданные поля.
  const changes: { id: string; fields: readonly ThemeSetting[]; values: ThemeValues }[] = [];
  if (patch.themeSettings !== undefined) {
    if (
      !patch.themeSettings ||
      typeof patch.themeSettings !== "object" ||
      Array.isArray(patch.themeSettings)
    )
      throw new Error("Укажите настройки по ID темы");
    for (const [id, values] of Object.entries(patch.themeSettings)) {
      const fields = (builtinAppearance(id) ?? externalThemes?.find((theme) => theme.id === id))
        ?.settings;
      if (!fields?.length) throw new Error("Настройки для этой темы недоступны");
      const normalized = normalizeThemePatch(fields, values);
      for (const field of fields) {
        const value = normalized[field.id];
        if (field.kind === "wallpaper" && typeof value === "string" && /^https?:/.test(value)) {
          normalized[field.id] = (await importWallpaper(value)).url;
        }
      }
      changes.push({ id, fields, values: normalized });
    }
  }
  return appearanceSection.update((current) => {
    const fonts =
      patch.fonts !== undefined ? mergeAppearanceFonts(current.fonts, patch.fonts) : current.fonts;
    const themeSettings = { ...current.themeSettings };
    for (const { id, fields, values } of changes)
      themeSettings[id] = { ...resolveThemeValues(fields, themeSettings[id]), ...values };
    return { choice: choice ?? current.choice, fonts, themeSettings };
  });
}

/** Colour-scheme-only write used by older callers; fonts on disk are preserved. */
export async function writeAppearanceChoice(
  value: unknown,
  availableThemeIds?: readonly string[],
): Promise<{ choice: AppearanceChoice }> {
  const settings = await writeAppearance(
    { choice: value },
    availableThemeIds?.map((id) => ({ id })),
  );
  return { choice: settings.choice };
}
