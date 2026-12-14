import { test } from "vite-plus/test";
import { createBrowserFixture } from "./browser-server.mjs";
import { createChromiumProcess } from "./chromium-driver.mjs";

/** Reuse Vite and Chromium for sequential tests, with a fresh browser context per attempt. */
export function browserTest(options) {
  return test.extend({
    browserProcesses: [
      // oxlint-disable-next-line no-empty-pattern -- Vitest fixture dependencies are destructured.
      async ({}, use) => {
        let server;
        let chromium;
        async function close() {
          try {
            await chromium?.close();
          } finally {
            await server?.close();
          }
        }
        try {
          await use(async () => {
            if (!server?.running || !chromium?.running) {
              await close();
              server = await createBrowserFixture(await options());
              chromium = await createChromiumProcess(server.directory);
            }
            return { server, chromium, close };
          });
        } finally {
          await close();
        }
      },
      { scope: "file" },
    ],
    session: async ({ browserProcesses, onTestFailed }, use) => {
      const { server, chromium, close } = await browserProcesses();
      onTestFailed(close);
      const browser = await chromium.createPage();
      try {
        await use({ fixture: server, browser });
      } finally {
        await browser.close();
      }
    },
  });
}
