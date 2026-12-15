import { expect, test, vi } from "vite-plus/test";
import { registerAgentCommands } from "../modules/agent/model/agent-commands.ts";
import { registerChat } from "../modules/agent-core/index.ts";

const commands = new Map();
registerAgentCommands(
  (id, _title, run, _enabled, _requires, meta) => commands.set(id, { run, meta }),
  "project-send",
);

test("chat.send accepts the message without waiting for the agent answer", async () => {
  let finish;
  const send = vi.fn(() => new Promise((resolve) => (finish = resolve)));
  const unregister = registerChat({
    key: "chat-long-running",
    projectId: "project-send",
    backend: "projector",
    label: "Projector",
    busy: () => false,
    visible: () => true,
    turns: () => [],
    tasks: () => [],
    capabilities: () => ({}),
    send,
  });
  try {
    const result = await commands.get("ide.agent.chat.send").run({ text: "Remember this" });
    expect(result).toEqual({ accepted: true, chat: "chat-long-running" });
    expect(send).toHaveBeenCalledWith("Remember this");
    expect(commands.get("ide.agent.chat.send").meta.description).toContain("не ожидая");
    finish();
  } finally {
    unregister();
  }
});
