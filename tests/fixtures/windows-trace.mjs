import { trace } from "../../packages/core/modules/os/modules/windows/trace.ts";

trace("node.preload");
await import("@zede/vio/register");
trace("vio.loaded");
