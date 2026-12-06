import { expect, test } from "vite-plus/test";
import {
  createLocalWorkspaceProfile,
  createSidebarRegistry,
  workspaceAside,
  workspaceUtility,
} from "../modules/workspace-api/index.ts";
import { workspaceSessionSchema } from "../modules/workspace/session.ts";

test("service sections are marked as the utility group and the trash needs write access", () => {
  expect(workspaceUtility.map((type) => type.id)).toEqual(["inbox", "hub", "trash"]);
  expect(workspaceUtility.every((type) => type.utility)).toBe(true);
  const writable = createSidebarRegistry(() => true, workspaceUtility);
  expect(writable.list().map((type) => type.id)).toEqual(["inbox", "hub", "trash"]);
  const readonly = createSidebarRegistry((capability) => capability !== "write", workspaceUtility);
  expect(readonly.list().map((type) => type.id)).toEqual(["inbox", "hub"]);
});

test("the work inbox is a utility sidebar section with its own open command, not a dock tab", () => {
  expect(workspaceUtility.some((type) => type.id === "inbox")).toBe(true);
  const profile = createLocalWorkspaceProfile("project");
  expect(profile.tabs?.some((tab) => tab.id === "inbox")).toBe(false);
  expect(profile.utility?.some((type) => type.id === "inbox")).toBe(true);
});

test("the local profile offers the inbox panel, the utility sections and the right-rail panels", () => {
  const profile = createLocalWorkspaceProfile("project");
  expect(profile.utility).toBe(workspaceUtility);
  expect(profile.aside).toBe(workspaceAside);
  expect(workspaceAside.map((type) => type.id)).toEqual(["terminals", "trajectory", "workflows"]);
});

test("the session remembers the last launched program", () => {
  const base = { tabs: [], activeKey: "", section: "files" };
  expect(workspaceSessionSchema.parse({ ...base, launcher: "claude" }).launcher).toBe("claude");
  expect(workspaceSessionSchema.safeParse({ ...base, launcher: 1 }).success).toBe(false);
  expect(workspaceSessionSchema.safeParse(base).success).toBe(true);
});

test("the session remembers a project override of the right panel", () => {
  const base = { tabs: [], activeKey: "", section: "files" };
  expect(workspaceSessionSchema.parse({ ...base, rightPanel: false }).rightPanel).toBe(false);
  expect(workspaceSessionSchema.parse({ ...base, asideWidth: 320 }).asideWidth).toBe(320);
  expect(workspaceSessionSchema.parse(base).rightPanel).toBe(undefined);
  expect(workspaceSessionSchema.safeParse({ ...base, rightPanel: "yes" }).success).toBe(false);
});
