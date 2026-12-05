import { nextTick, ref } from "vue";

/** Chat-role the settings should open after launching from the new-session island or roles panel. */
export const focusedRoleId = ref("");

/** Navigation id of one global role page under "Роли агентов", e.g. "agent-role:listener". */
export const roleSection = (id: string) => `agent-role:${id}`;

/** Role id extracted from a global settings navigation id, or undefined for other sections. */
export const roleOf = (section: string): string | undefined =>
  section.startsWith("agent-role:") ? section.slice("agent-role:".length) : undefined;

/** Navigation id of one project role page under "Роли проекта", e.g. "project-role:role-1234". */
export const projectRoleSection = (id: string) => `project-role:${id}`;

/** Role id extracted from a project settings navigation id, or undefined for other sections. */
export const projectRoleOf = (section: string): string | undefined =>
  section.startsWith("project-role:") ? section.slice("project-role:".length) : undefined;

/** Scrolls the role card into view once its settings page is on screen. */
export async function revealFocusedRole(id: string): Promise<void> {
  if (!id || focusedRoleId.value !== id) return;
  await nextTick();
  await nextTick();
  document.querySelector(`[data-role-id="${CSS.escape(id)}"]`)?.scrollIntoView({
    block: "nearest",
  });
  if (focusedRoleId.value === id) focusedRoleId.value = "";
}
