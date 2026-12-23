import { existsSync } from "node:fs";

// The published package fixes node-pty modes after install; in the checkout the compiled helper
// does not exist, and `vp install` must stay a no-op here.
const helperUrl = new URL("../packages/cli/app/fix-node-pty.js", import.meta.url);
if (existsSync(helperUrl)) await import(helperUrl.href);
