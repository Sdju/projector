import { availableParallelism } from "node:os";
import { defineConfig } from "vite-plus";
import base from "./vite.config.ts";

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    exclude: [
      "packages/client/tests/*-browser.test.mjs",
      "packages/server/tests/environment-runtime.test.mjs",
    ],
    // Mixed suites (Hub, terminal input, plugins) still run their non-browser cases.
    env: { PROJECTOR_TEST_NO_BROWSER: "1" },
    maxWorkers: !process.env.CI && availableParallelism() >= 16 ? 10 : base.test?.maxWorkers,
  },
});
