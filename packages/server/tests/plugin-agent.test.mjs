import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { expect, test } from "vite-plus/test";
import { acpProgram } from "../modules/agents/acp/acp-programs.ts";
import { createPluginAgent } from "../modules/agents/plugin/index.ts";

test("a plugin agent becomes a plain ACP backend", () => {
  const capabilities = { _meta: { source: "fixture" } };
  const backend = createPluginAgent({
    id: "fixture-agent",
    title: "Fixture Agent",
    caption: "Chats through the fixture ACP server",
    program: "fixture-chat",
    terminal: { executable: "fixture-bin" },
    command: "node",
    args: ["acp.js"],
    binary: "fixture-acp",
    clientCapabilities: capabilities,
  });

  expect(backend.id).toBe("fixture-agent");
  expect(backend.label).toBe("Fixture Agent");
  expect(backend.program).toBe("fixture-chat");
  expect(backend.terminal).toStrictEqual({
    program: "fixture-chat",
    executable: "fixture-bin",
    title: "Fixture Agent",
  });
  expect(backend.capabilities?.hosted).toBe(true);
  for (const method of ["run", "controls", "commands", "sessions"]) {
    expect(typeof backend[method]).toBe("function");
  }

  const program = acpProgram("fixture-agent");
  expect(program).toMatchObject({
    id: "fixture-agent",
    label: "Fixture Agent",
    command: "node",
    args: ["acp.js"],
    binary: "fixture-acp",
    clientCapabilities: capabilities,
  });
  expect(program.dialect).toBeUndefined();
  expect(program.forms).toBeUndefined();
  expect(program.extensions).toBeUndefined();
});

test("a plugin agent without a program falls back to its id", () => {
  const backend = createPluginAgent({
    id: "fixture-plain",
    title: "Plain Fixture",
    command: "fixture-plain",
  });

  expect(backend.program).toBe("fixture-plain");
  expect(backend.terminal).toStrictEqual({
    program: "fixture-plain",
    executable: "fixture-plain",
    title: "Plain Fixture",
  });
  expect(acpProgram("fixture-plain")).toMatchObject({ args: [] });
  expect(acpProgram("fixture-plain").binary).toBeUndefined();
  expect(acpProgram("fixture-plain").clientCapabilities).toBeUndefined();
});

test("an explicit terminal program overrides the agent program", () => {
  const backend = createPluginAgent({
    id: "fixture-terminal",
    title: "Terminal Fixture",
    program: "fixture-chat",
    terminal: { program: "fixture-terminal-bin", title: "Fixture Shell" },
    command: "fixture-terminal",
  });

  expect(backend.terminal).toStrictEqual({
    program: "fixture-terminal-bin",
    executable: "fixture-chat",
    title: "Fixture Shell",
  });
  // The ACP backend reports the terminal program as its own, like every built-in agent.
  expect(backend.program).toBe("fixture-terminal-bin");
});

test("a declarative plugin agent without command is refused", () => {
  expect(() => createPluginAgent({ id: "fixture-code", title: "Code Fixture" })).toThrow(
    /должен указать command/,
  );
});

test("a plugin agent carries defaultFeatures from the manifest", () => {
  const backend = createPluginAgent({
    id: "fixture-features",
    title: "Features Fixture",
    command: "fixture-features",
    defaultFeatures: ["widgets", "web-search"],
  });
  expect(backend.defaultFeatures).toEqual(["widgets", "web-search"]);
});

test("a plugin agent resolves ${plugin} in args to an absolute root with spaces", () => {
  const pluginRoot = join(tmpdir(), "plugin root with spaces $& $$");
  const args = ["${plugin}", "${plugin}" + sep + "agent.js", "--plain=value", "plain arg"];
  const backend = createPluginAgent(
    {
      id: "fixture-plugin-root",
      title: "Plugin Root Fixture",
      command: "node",
      args,
    },
    pluginRoot,
  );

  const expectedRoot = resolve(pluginRoot);
  expect(acpProgram(backend.id).args).toEqual([
    expectedRoot,
    join(expectedRoot, "agent.js"),
    "--plain=value",
    "plain arg",
  ]);
  expect(args).toEqual(["${plugin}", "${plugin}" + sep + "agent.js", "--plain=value", "plain arg"]);
});

test("a plugin agent refuses ${plugin} when the package root is unknown", () => {
  expect(() =>
    createPluginAgent({
      id: "fixture-no-root",
      title: "No Root Fixture",
      command: "node",
      args: ["${plugin}/agent.js"],
    }),
  ).toThrow(/корень пакета неизвестен/);
});
