import type { LaunchItem } from "@ai-projector/core/modules/launcher/index.ts";
import {
  launchScopeTitles,
  launchSectionTitles,
  parseLaunchQuery,
} from "@ai-projector/core/modules/launcher/index.ts";

export interface PaletteStatusState {
  error: string;
  busy: boolean;
  focus?: unknown;
  detailLoading?: boolean;
  loading: boolean;
  warning: string;
  items: readonly unknown[];
}

export interface PaletteInfoValue {
  stateLabel?: string;
  command?: string;
  url?: string;
  path?: string;
  docker?: string | boolean;
}

export interface PaletteFailureValue {
  exitCode: number | null;
  command: string;
  output?: string;
}

export function paletteStatusText(state: PaletteStatusState): string {
  if (state.error) return state.error;
  if (state.busy) return "Запускаю…";
  if (state.focus) return state.detailLoading ? "Загрузка…" : "";
  if (state.loading) return "Поиск…";
  return state.warning || (state.items.length ? "" : "Ничего не найдено");
}

export function paletteScopeTitle(query: string): string {
  const scope = parseLaunchQuery(query).scope;
  return scope === "all" ? "" : launchScopeTitles[scope];
}

export function paletteInfoText(value: PaletteInfoValue | undefined): string {
  if (!value) return "";
  const marks = { idle: "○", starting: "●", running: "●", stopping: "◐", error: "✖" } as const;
  const state = value.stateLabel ?? "idle";
  const parts = [value.stateLabel, value.command, value.url].filter(Boolean);
  return [value.path, `${marks[state as keyof typeof marks]} ${parts.join(" · ")}`, value.docker]
    .filter(Boolean)
    .join("\n");
}

export function paletteFailureText(value: PaletteFailureValue | undefined): string {
  if (!value) return "";
  const code = value.exitCode === null ? "" : ` (код ${value.exitCode})`;
  return `«${value.command}» завершилась с ошибкой${code}\n\n${value.output || "Вывод терминала пуст."}`;
}

export function paletteItemTitle(item: LaunchItem): string {
  const marks = { running: "●", starting: "●", stopping: "◐", error: "✖" } as const;
  const name = item.status ? `${marks[item.status.state]} ${item.name}` : item.name;
  return item.favorite ? `★ ${name}` : name;
}

export function paletteSectionTitle(
  item: LaunchItem,
  index: number,
  items: readonly LaunchItem[],
): string {
  return item.section && item.section !== items[index - 1]?.section
    ? launchSectionTitles[item.section]
    : "";
}

export function paletteRowHint(item: LaunchItem): string {
  const [first, second] = item.actions ?? [];
  return second
    ? `${item.description} · Enter: ${first.title} · Ctrl+Enter: ${second.title}`
    : item.description;
}
