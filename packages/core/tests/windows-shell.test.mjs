import { expect, onTestFinished, test } from "vite-plus/test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { os } from "../modules/os/index.ts";
import { psMark } from "../modules/os/modules/windows/trace.ts";
import { startDesktopShell } from "../modules/os/modules/windows/shell.ts";

test(
  "Windows tray registers the hotkey, delivers a press and releases it on exit",
  { skip: process.platform !== "win32" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "projector-win-tray-"));
    const data = join(root, "projector");
    await mkdir(data);
    const previous = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = root;
    await writeFile(join(data, "launcher.pid"), `${process.pid}\n`);
    let pressed = 0;
    const shell = await startDesktopShell(data, {
      onActivate() {},
      onHotkey() {
        pressed++;
      },
      onSettings() {},
      onRestart() {},
      onQuit() {},
    });
    onTestFinished(async () => {
      await shell.stop();
      if (previous === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = previous;
    });
    expect(await shell.configure("Ctrl+Alt+Space")).toBe("registered");
    expect(await os.shortcutStatus()).toMatchObject({
      supported: true,
      active: true,
      shortcut: "Ctrl+Alt+Space",
    });
    expect(await os.shortcutAvailable("Ctrl+Alt+Space")).toEqual({
      supported: true,
      available: true,
    });
    const { runPowerShell } = await import("../modules/os/modules/windows/ps.ts");
    const press = () =>
      runPowerShell(`
${psMark("compile")}
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class K { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }
"@
${psMark("compiled")}
foreach ($k in 0x11, 0x12, 0x20) { [K]::keybd_event($k, 0, 0, [UIntPtr]::Zero) }
Start-Sleep -Milliseconds 100
foreach ($k in 0x20, 0x12, 0x11) { [K]::keybd_event($k, 0, 2, [UIntPtr]::Zero) }
`);
    for (let attempt = 0; attempt < 5 && pressed === 0; attempt++) {
      await press();
      for (let i = 0; i < 20 && pressed === 0; i++) await new Promise((r) => setTimeout(r, 100));
    }
    expect(pressed, "the hotkey press reached onHotkey").toBeGreaterThan(0);
    await shell.stop();
    expect(await os.shortcutStatus()).toEqual({ supported: true, active: false, shortcut: "" });
  },
);
