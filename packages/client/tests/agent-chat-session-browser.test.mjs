import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<link rel="icon" href="data:," />
<div id="root"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h, ref } from "vue";
  import { provideIdeCommands } from "/packages/client/modules/ide/index.ts";
  import { registerClientAgent } from "/packages/client/modules/agents-integration/catalog/index.ts";
  import { viewers } from "/packages/client/modules/agent-core/model/chat-state.ts";
  import { useAgent } from "/packages/client/modules/agent-core/index.ts";
  import AgentChat from "/packages/client/modules/agent/ui/AgentChat.vue";

  const state = (window.fixture = {
    controlsCalls: 0,
    commandsCalls: 0,
    permissionsAnswered: [],
    mounted: true,
    finishTurn: null,
    ready: false,
  });

  const originalFetch = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("/api/agent/history/")) {
      return Response.json({ turns: [] });
    }
    if (url.startsWith("/api/agent/defaults")) {
      return Response.json({ defaults: {} });
    }
    if (url.startsWith("/api/agent/controls")) {
      state.controlsCalls++;
      return Response.json({
        controls: [
          {
            id: "model",
            category: "model",
            name: "Model",
            current: "fast",
            options: [{ value: "fast", label: "Fast" }],
          },
        ],
        capabilities: { editSessions: true, deleteSessions: true },
      });
    }
    if (url.startsWith("/api/agent/commands")) {
      state.commandsCalls++;
      return Response.json({ commands: [{ name: "ping", description: "Ping" }] });
    }
    if (url.startsWith("/api/agent/sessions/load")) {
      return Response.json({
        turns: [
          { id: "u-s2", role: "user", text: "from session 2", at: 1, tools: [] },
          {
            id: "a-s2",
            role: "assistant",
            text: "answer from session 2",
            at: 2,
            tools: [],
            session: { id: "ses-2" },
          },
        ],
      });
    }
    if (url.startsWith("/api/agent/sessions")) {
      return Response.json({
        sessions: [{ id: "ses-2", title: "Second session", updatedAt: 100 }],
      });
    }
    if (url.startsWith("/api/agent/recent")) {
      return Response.json({ chats: [] });
    }
    if (url.endsWith("/api/agent/tool-result")) {
      const body = JSON.parse(init.body || "{}");
      state.permissionsAnswered.push({ url, body });
      return Response.json({ ok: true });
    }
    if (url === "/api/agent") {
      const body = JSON.parse(init.body || "{}");
      const emit = (event, data) =>
        window.dispatchEvent(
          new CustomEvent("projector:agent", { detail: { stream: body.stream, event, data } }),
        );
      if (body.message === "first prompt") {
        setTimeout(() => {
          emit("permission-request", {
            id: "perm-1",
            tool: "bash",
            title: "Run echo",
            detail: "echo hi",
          });
        }, 20);
        state.finishTurn = () => {
          emit("done", { text: "first answer" });
          emit("end", {});
        };
      } else {
        setTimeout(() => {
          emit("done", { text: "reply to " + body.message });
          emit("end", {});
        }, 20);
      }
      return Response.json({ accepted: true }, { status: 202 });
    }
    if (url.includes("/api/projects/")) {
      return Response.json({ root: "/tmp/project", jobs: [], items: [] });
    }
    if (url.startsWith("/api/")) {
      return Response.json({});
    }
    return originalFetch(input, init);
  };

  const show = ref(true);
  state.unmount = () => {
    show.value = false;
  };
  state.registerAgent = () => {
    registerClientAgent({ backend: "ext-demo", builtin: false, title: "Ext Demo" });
  };
  state.viewersCount = () => [...viewers.values()].reduce((a, b) => a + b, 0);
  let agentHandle;
  state.chat = () =>
    (agentHandle ??= useAgent("proj-session", undefined, { backend: "ext-demo", chatId: "c1" }));

  const app = createApp({
    setup() {
      provideIdeCommands();
      return () =>
        show.value
          ? h(AgentChat, { projectId: "proj-session", backend: "ext-demo", chatId: "c1" })
          : null;
    },
  });
  app.mount("#root");
  state.ready = true;
</script>`;

test(
  "AgentChat handles availability recovery, draft, queue, permissions, edit, session switch, and unmount cleanup",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/chat-session": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/chat-session"));

    // Starts unavailable: controls/commands are not loaded yet and composer is hidden.
    expect(await browser.evaluate("fixture.controlsCalls")).toBe(0);
    expect(await browser.evaluate("fixture.commandsCalls")).toBe(0);
    expect(await browser.evaluate("fixture.viewersCount()")).toBe(1);

    // External agent becomes available -> loadControls and loadCommands fire automatically.
    await browser.evaluate("fixture.registerAgent()");
    await expect.poll(() => browser.evaluate("fixture.controlsCalls")).toBe(1);
    await expect.poll(() => browser.evaluate("fixture.commandsCalls")).toBe(1);

    // Draft updates through composer v-model and sends first prompt.
    await expect
      .poll(() => browser.evaluate('document.querySelector(".agent-input .cm-content") !== null'))
      .toBe(true);
    await browser.click(".agent-input .cm-content");
    await browser.call("Input.insertText", { text: "first prompt" });
    await expect.poll(() => browser.evaluate("fixture.chat().draft.value")).toBe("first prompt");

    await browser.evaluate("void fixture.chat().send()");
    await expect.poll(() => browser.evaluate("fixture.chat().busy.value")).toBe(true);

    // Second message while busy goes into the queue.
    await browser.evaluate('fixture.chat().send("queued prompt")');
    expect(await browser.evaluate("fixture.chat().queue.value.map(q => q.text)")).toEqual([
      "queued prompt",
    ]);

    // Permission request renders and clicking Allow sends decision.
    await expect
      .poll(() => browser.evaluate('document.querySelector(".permission") !== null'))
      .toBe(true);
    await browser.click('button[title="Разрешить"]');
    await expect.poll(() => browser.evaluate("fixture.permissionsAnswered.length")).toBe(1);
    expect(await browser.evaluate("fixture.permissionsAnswered[0].body.output.allow")).toBe(true);

    // Finish first turn -> queued prompt drains and finishes too.
    await browser.evaluate("fixture.finishTurn()");
    await expect
      .poll(() => browser.evaluate("fixture.chat().turns.value.map(t => t.text)"))
      .toEqual(["first prompt", "first answer", "queued prompt", "reply to queued prompt"]);
    await expect.poll(() => browser.evaluate("fixture.chat().busy.value")).toBe(false);

    // Edit populates draft and cancelEdit clears it.
    await browser.evaluate("fixture.chat().edit(fixture.chat().turns.value[0].id)");
    expect(await browser.evaluate("fixture.chat().draft.value")).toBe("first prompt");
    expect(await browser.evaluate("fixture.chat().editing.value")).toBeTruthy();
    await browser.evaluate("fixture.chat().cancelEdit()");
    expect(await browser.evaluate("fixture.chat().draft.value")).toBe("");
    expect(await browser.evaluate("fixture.chat().editing.value")).toBe("");

    // Switch session loads the other session's turns.
    await browser.evaluate('fixture.chat().resumeSession("ses-2")');
    await expect
      .poll(() => browser.evaluate("fixture.chat().turns.value.map(t => t.text)"))
      .toEqual(["from session 2", "answer from session 2"]);

    // Unmounting releases viewer presence cleanly.
    await browser.evaluate("fixture.unmount()");
    await expect.poll(() => browser.evaluate("fixture.viewersCount()")).toBe(0);
  },
);
