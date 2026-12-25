import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const chromium =
  process.env.PROJECTOR_TEST_NO_BROWSER === "1"
    ? undefined
    : [
        process.env.CHROMIUM_BIN,
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
      ]
        .filter(Boolean)
        .find(existsSync);

/** Isolated Chromium for native input contracts; no user profile or app server. */
export async function createChromium(directory) {
  const browser = await createChromiumProcess(directory);
  try {
    const page = await browser.createPage({ isolated: false });
    return Object.assign(page, { close: browser.close });
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function createChromiumProcess(directory) {
  const child = spawn(
    chromium,
    [
      "--headless",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      // Headless Chromium otherwise reports (hover: none); desktop UI fixtures target a mouse.
      "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
      "--no-first-run",
      "--no-default-browser-check",
      // Chromium exits on EOF even if the worker is killed before its cleanup hooks run.
      "--remote-debugging-pipe",
      `--user-data-dir=${join(directory, `chromium-${randomUUID()}`)}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  const [, , diagnostics, input, output] = child.stdio;
  const exited = new Promise((resolve) => child.once("close", resolve));
  let stderr = "";
  diagnostics.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-3000);
  });
  const pending = new Map();
  const pages = new Map();
  let failure;
  function disconnect(error) {
    failure ??= error;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(failure);
    }
    pending.clear();
  }
  child.once("error", disconnect);
  input.on("error", disconnect);
  output.on("error", disconnect);
  output.once("close", () => disconnect(new Error(`Chromium disconnected: ${stderr}`)));
  const close = async () => {
    input.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timer);
  };
  try {
    let nextId = 0;
    // CDP pipe messages are NUL-delimited JSON, possibly split across UTF-8 chunks.
    let buffer = "";
    output.setEncoding("utf8").on("data", (chunk) => {
      const frames = (buffer + chunk).split("\0");
      buffer = frames.pop();
      for (const frame of frames) {
        const message = JSON.parse(frame);
        pages.get(message.sessionId)?.(message);
        const request = pending.get(message.id);
        if (!request) continue;
        pending.delete(message.id);
        clearTimeout(request.timer);
        if (message.error) request.reject(new Error(JSON.stringify(message.error)));
        else request.resolve(message.result);
      }
    });
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        input.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      });
    await send("Browser.getVersion");
    async function createPage({ isolated = true } = {}) {
      const browserContextId = isolated
        ? (await send("Target.createBrowserContext")).browserContextId
        : undefined;
      let sessionId;
      const dispose = async () => {
        pages.delete(sessionId);
        if (browserContextId && !failure && input.writable)
          await send("Target.disposeBrowserContext", { browserContextId });
      };
      try {
        const { targetId } = await send("Target.createTarget", {
          url: "about:blank",
          browserContextId,
        });
        ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
        const errors = [];
        const lifecycle = [];
        pages.set(sessionId, (message) => {
          if (["Inspector.targetCrashed", "Inspector.detached"].includes(message.method))
            lifecycle.push({ method: message.method, params: message.params });
          if (message.method === "Runtime.exceptionThrown")
            errors.push(message.params.exceptionDetails);
          if (message.method === "Log.entryAdded" && message.params.entry.level === "error")
            errors.push(message.params.entry);
        });
        const call = (method, params) =>
          send(
            method,
            method === "Input.dispatchMouseEvent" && params
              ? { pointerType: "mouse", ...params }
              : params,
            sessionId,
          );
        await call("Runtime.enable");
        await call("Page.enable");
        await call("Log.enable");
        await call("Inspector.enable");
        const evaluate = async (expression) => {
          const result = await call("Runtime.evaluate", {
            expression,
            awaitPromise: true,
            returnByValue: true,
          });
          if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
          return result.result.value;
        };
        // Responsive toolbars can mount before a transition has moved them into view.
        const targetPoint = (selector) =>
          evaluate(`new Promise((resolve, reject) => {
          const selector = ${JSON.stringify(selector)};
          const deadline = performance.now() + 5000;
          let previous;
          function check() {
            const element = document.querySelector(selector);
            const rect = element?.getBoundingClientRect();
            if (rect?.width && rect.height) {
              const x = rect.x + rect.width / 2;
              const y = rect.y + rect.height / 2;
              if (element.contains(document.elementFromPoint(x, y))) {
                if (previous?.x === x && previous.y === y) return resolve({ x, y });
                previous = { x, y };
              } else previous = undefined;
            }
            if (performance.now() > deadline) return reject(new Error("Target not clickable: " + selector));
            requestAnimationFrame(check);
          }
          check();
        })`);
        return {
          targetPoint,
          close: dispose,
          call,
          evaluate,
          errors,
          get diagnostics() {
            return { stderr: stderr.slice(-3000), lifecycle };
          },
          // Self-running fixtures signal completion explicitly; no virtual-time budget or DOM dump.
          async result(url) {
            const navigation = await call("Page.navigate", { url });
            if (navigation.errorText) throw new Error(navigation.errorText);
            const deadline = Date.now() + 30000;
            while (Date.now() < deadline) {
              const result = await evaluate("document.querySelector('#result')?.textContent");
              if (result && result !== "WAITING") return result;
              // A crashed fixture or an uncaught exception cannot finish the page script.
              const fatal = errors.find(
                (error) =>
                  error.exceptionId !== undefined ||
                  error.text?.includes("net::ERR_CONNECTION_REFUSED"),
              );
              if (fatal || lifecycle.length)
                throw new Error(`Fixture failed: ${url}\n${JSON.stringify(fatal ?? lifecycle)}`);
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error(
              `Fixture did not finish: ${url}\n${JSON.stringify(errors)}\n${stderr.slice(-2000)}`,
            );
          },
          async open(url) {
            const navigation = await call("Page.navigate", { url });
            if (navigation.errorText) throw new Error(navigation.errorText);
            const deadline = Date.now() + 30000;
            while (!(await evaluate("Boolean(window.fixture?.ready)"))) {
              if (errors.length) throw new Error(JSON.stringify(errors));
              if (Date.now() > deadline) {
                const state = await evaluate(`({
                  url: location.href,
                  readyState: document.readyState,
                  lastRequests: performance.getEntriesByType("resource")
                    .slice(-8).map(({ name, responseStatus }) => [name, responseStatus]),
                })`);
                throw new Error(`Fixture did not become ready: ${url}\n${JSON.stringify(state)}`);
              }
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
          },
          viewport: (width, height = 900) =>
            call("Emulation.setDeviceMetricsOverride", {
              width,
              height,
              deviceScaleFactor: 1,
              mobile: false,
            }),
          async click(selector, { stable = false } = {}) {
            // Scroll first: a target below the viewport would otherwise get a click outside it, and
            // the chat fixture's height depends on how late the webfonts finish loading.
            const point = stable
              ? await targetPoint(selector)
              : await evaluate(
                  `(() => {
                const element = document.querySelector(${JSON.stringify(selector)});
                element.scrollIntoView({ block: "center", inline: "center" });
                const r = element.getBoundingClientRect();
                return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
              })()`,
                );
            await call("Input.dispatchMouseEvent", {
              type: "mousePressed",
              button: "left",
              clickCount: 1,
              ...point,
            });
            await call("Input.dispatchMouseEvent", {
              type: "mouseReleased",
              button: "left",
              clickCount: 1,
              ...point,
            });
          },
          async key(key, code = key) {
            const windowsVirtualKeyCode = {
              Enter: 13,
              Tab: 9,
              Escape: 27,
              ArrowLeft: 37,
              ArrowUp: 38,
              ArrowRight: 39,
              ArrowDown: 40,
              Home: 36,
              End: 35,
              " ": 32,
            }[key];
            await call("Input.dispatchKeyEvent", {
              type: "keyDown",
              key,
              code,
              windowsVirtualKeyCode,
              ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}),
            });
            await call("Input.dispatchKeyEvent", {
              type: "keyUp",
              key,
              code,
              windowsVirtualKeyCode,
            });
          },
        };
      } catch (error) {
        await dispose();
        throw error;
      }
    }
    return {
      pid: child.pid,
      createPage,
      close,
      get running() {
        return !failure && input.writable;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
