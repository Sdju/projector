/** Navigation id of one global preset page under "Пресеты агента", e.g. "agent-preset:preset-1234". */
export const presetSection = (id: string) => `agent-preset:${id}`;

/** Preset id extracted from a global settings navigation id, or undefined for other sections. */
export const presetOf = (section: string): string | undefined =>
  section.startsWith("agent-preset:") ? section.slice("agent-preset:".length) : undefined;

/** Navigation id of one project preset page under "Пресеты проекта", e.g. "project-preset:preset-1234". */
export const projectPresetSection = (id: string) => `project-preset:${id}`;

/** Preset id extracted from a project settings navigation id, or undefined for other sections. */
export const projectPresetOf = (section: string): string | undefined =>
  section.startsWith("project-preset:") ? section.slice("project-preset:".length) : undefined;
