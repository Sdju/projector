import { describe, expect, it } from "vite-plus/test";
import { resolveEditorLaunch } from "../modules/os/index.ts";

describe("resolveEditorLaunch", () => {
  it("prefers explicit editor, then $VISUAL, then $EDITOR, then code/cursor", () => {
    const available = new Set(["/usr/bin/cursor", "/usr/bin/nvim"]);
    const resolveBin = (bin) => (available.has(`/usr/bin/${bin}`) ? `/usr/bin/${bin}` : undefined);

    expect(
      resolveEditorLaunch("/tmp/my file (тест).ts", {
        line: 42,
        env: { VISUAL: "nvim", EDITOR: "vi" },
        resolveBin,
      }),
    ).toEqual({
      command: "/usr/bin/nvim",
      args: ["+42", "/tmp/my file (тест).ts"],
    });

    expect(
      resolveEditorLaunch("/tmp/my file (тест).ts", {
        line: 15,
        env: {},
        resolveBin,
      }),
    ).toEqual({
      command: "/usr/bin/cursor",
      args: ["-g", "/tmp/my file (тест).ts:15"],
    });
  });

  it("preserves extra flags from $VISUAL and returns null when no editor exists", () => {
    const plan = resolveEditorLaunch("/repo/app.ts", {
      line: 7,
      env: { VISUAL: "code --reuse-window" },
      resolveBin: (bin) => (bin === "code" ? "/usr/bin/code" : undefined),
    });
    expect(plan).toEqual({
      command: "/usr/bin/code",
      args: ["--reuse-window", "-g", "/repo/app.ts:7"],
    });
    expect(
      resolveEditorLaunch("/repo/app.ts", { env: {}, resolveBin: () => undefined }),
    ).toBeNull();
  });
});
