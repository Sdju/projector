import { assertText } from "./agent.ts";

export function validatePluginKeywords(value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 20)
    throw new Error("keywords плагина должен быть массивом не более чем из 20 строк");
  for (const keyword of value) assertText(keyword, "Keyword плагина", 100);
}

export function validateDependencyMap(
  value: unknown,
  label: string,
  isPluginPackageName: (value: unknown) => value is string,
): void {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} должен быть объектом`);
  const forbidden = ["__proto__", "constructor", "prototype"].find((key) =>
    Object.hasOwn(value, key),
  );
  if (forbidden) throw new Error(`${label}: недопустимое поле ${forbidden}`);
  const entries = Object.entries(value);
  if (entries.length > 200) throw new Error(`${label}: не более 200 записей`);
  for (const [key, spec] of entries) {
    if (!isPluginPackageName(key)) throw new Error(label + ": некорректное имя пакета " + key);
    if (
      typeof spec !== "string" ||
      !spec ||
      spec.length > 200 ||
      spec.includes("\n") ||
      spec.includes("\0")
    )
      throw new Error(
        `${label}: версия ${key} должна быть непустой строкой до 200 символов без переводов строк и NUL`,
      );
    if (/^(workspace|catalog|file|link|portal):/.test(spec))
      throw new Error(`${label}: недопустимый протокол у ${key}`);
  }
}
