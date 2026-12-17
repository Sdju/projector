import { vi } from "vite-plus/test";
import { os } from "@ai-projector/core/modules/os/index.ts";

// Intercept before the Windows adapter resolves git to an absolute executable path.
export function mockGitClone(run) {
  const execFile = os.tools.execFile;
  vi.spyOn(os.tools, "execFile").mockImplementation(async (command, args, options) => {
    if (command !== "git" || !args.includes("clone")) return execFile(command, args, options);
    await run(args, options);
    return { stdout: "", stderr: "" };
  });
}
