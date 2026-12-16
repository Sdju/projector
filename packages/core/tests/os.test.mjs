import { expect, onTestFinished, test } from "vite-plus/test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile, rm, mkdir, cp, readlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { os, createOs, UnsupportedPlatformError } from "../modules/os/index.ts";

// This file runs without GI loaders/display: importing os must not load GTK or D-Bus.
test("central process helpers capture output and preserve failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "projector-os-process-run-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const output = await os.tools.execFile(
    process.execPath,
    ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "a b", "x^y"],
    { cwd: directory },
  );
  expect(JSON.parse(output.stdout)).toStrictEqual(["a b", "x^y"]);
  const shell = await os.tools.exec("echo shell-ok", { cwd: directory });
  expect(shell.stdout.trim()).toBe("shell-ok");
  expect(
    os.tools.execFileSync(process.execPath, ["-e", "process.stdout.write('sync-ok')"], {
      cwd: directory,
    }),
  ).toBe("sync-ok");
  const child = os.tools.spawnProcess({
    command: process.execPath,
    args: ["-e", "process.stdout.write('spawned')"],
    cwd: directory,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (!child.stdout) throw new Error("stdout pipe expected");
  let spawned = "";
  child.stdout.on("data", (chunk) => (spawned += chunk));
  await once(child, "close");
  expect(spawned).toBe("spawned");
  const failed = await os.tools
    .execFile(process.execPath, ["-e", "console.error('bad'); process.exit(3)"], { cwd: directory })
    .catch((error) => error);
  expect(failed.code).toBe(3);
  expect(failed.stderr).toContain("bad");
});

test("OS selection is automatic; unsupported systems never fall through to Linux operations", async () => {
  expect(os.platform).toBe(process.platform);
  const windows = createOs("win32");
  expect(windows.supported).toBe(true);
  expect(windows.capabilities.nativeDesktop).toBe(true);
  expect(windows.capabilities.giLoader).toBe(false);
  expect(createOs("linux").capabilities.giLoader).toBe(true);
  expect(windows.capabilities.processInspection).toBe(true);
  expect(windows.capabilities.fileOperations).toBe(true);
  const invocation = windows.shellLaunch({ kind: "command", command: "echo hi" });
  if (/powershell|pwsh/i.test(invocation.file))
    expect(invocation.args.includes("-Command")).toBeTruthy();
  else expect(invocation.args).toStrictEqual(["-c", "echo hi"]);
  await expect(
    windows.runDesktop("http://localhost", "nope", {
      dataDirectory: "x",
      createPalette: async () => {
        throw new Error("палитра не создаётся");
      },
    }),
  ).rejects.toThrow("Неизвестная команда");
  expect(await windows.shortcutStatus()).toStrictEqual({
    supported: true,
    active: false,
    shortcut: "",
  });
  const mac = createOs("darwin");
  expect(mac.supported).toBe(true);
  expect(mac.capabilities.nativeDesktop).toBe(mac.capabilities.gtkPalette);
  expect(typeof mac.capabilities.gtkPalette).toBe("boolean");
  expect(mac.capabilities.giLoader).toBe(false);
  if (mac.capabilities.nativeDesktop) mac.requireSupported("native desktop");
  for (const platform of ["freebsd"]) {
    const adapter = createOs(platform);
    expect(adapter.supported).toBe(false);
    expect(adapter.capabilities.nativeDesktop).toBe(false);
    expect(await adapter.processes.list()).toBe(null);
    for (const operation of [
      () => adapter.shell(),
      () => adapter.catalog(),
      () => adapter.windows.openBrowser("http://localhost"),
      () => adapter.tools.moveNoReplace("a", "b"),
    ]) {
      expect(operation).toThrow(UnsupportedPlatformError);
      expect(operation).toThrow(
        expect.objectContaining({
          code: "ERR_OS_UNSUPPORTED",
          message: expect.stringContaining(platform),
        }),
      );
    }
    expect(await adapter.shortcutStatus()).toStrictEqual({
      supported: false,
      active: false,
      shortcut: "",
    });
    expect(await adapter.desktopPid("dev.projector.Launcher")).toBe(undefined);
  }
});

test("Windows data and config directories follow an explicit XDG override, then LOCALAPPDATA/APPDATA", () => {
  const adapter = createOs("win32");
  const previous = {
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    APPDATA: process.env.APPDATA,
  };
  try {
    process.env.XDG_DATA_HOME = join("C:", "custom projector data");
    expect(adapter.dataHome()).toBe(process.env.XDG_DATA_HOME);
    delete process.env.XDG_DATA_HOME;
    process.env.LOCALAPPDATA = join("D:", "Local");
    expect(adapter.dataHome()).toBe(process.env.LOCALAPPDATA);
    expect(adapter.desktopPaths().bin).toBe(join(process.env.LOCALAPPDATA, "bin"));
    process.env.XDG_CONFIG_HOME = join("C:", "custom projector config");
    expect(adapter.configHome()).toBe(process.env.XDG_CONFIG_HOME);
    delete process.env.XDG_CONFIG_HOME;
    process.env.APPDATA = join("D:", "Roaming");
    expect(adapter.configHome()).toBe(process.env.APPDATA);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test(
  "Windows process identity, family, cwd and restart wait use the same live process",
  { skip: process.platform !== "win32" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-process-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      cwd: directory,
      stdio: "ignore",
      windowsHide: true,
    });
    onTestFinished(() => child.kill());
    await once(child, "spawn");
    const identity = await os.processes.identity(child.pid);
    expect(identity).toBeTruthy();
    expect(
      (await os.processes.descendants(process.pid)).find((entry) => entry.pid === child.pid)
        ?.started,
    ).toBe(identity);
    expect((await os.processes.workingDirectory(child.pid, "fallback")).toLowerCase()).toBe(
      directory.toLowerCase(),
    );
    await expect(os.processes.waitForExit(child.pid, 60)).rejects.toThrow(/не завершился/);
    const exited = once(child, "exit");
    child.kill();
    await exited;
    await os.processes.waitForExit(child.pid, 1000);
    expect(await os.processes.identity(child.pid)).toBe(null);
    expect(await os.processes.workingDirectory(child.pid, "fallback")).toBe("fallback");
  },
);

test(
  "Windows move preserves both files on a collision and handles Unicode paths",
  { skip: process.platform !== "win32" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-move-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const source = join(directory, "источник файл");
    const target = join(directory, "назначение файл");
    await writeFile(source, "source");
    await writeFile(target, "target");
    await os.tools.moveNoReplace(source, target);
    expect(await readFile(source, "utf8")).toBe("source");
    expect(await readFile(target, "utf8")).toBe("target");
    await rm(target);
    await os.tools.moveNoReplace(source, target);
    expect(await readFile(target, "utf8")).toBe("source");
    await expect(readFile(source)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test(
  "Windows install writes a silent Start menu shortcut and a command for a path with spaces",
  { skip: process.platform !== "win32" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-install-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const root = join(directory, "checkout with spaces");
    const previous = {
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    };
    process.env.APPDATA = join(directory, "roaming");
    process.env.LOCALAPPDATA = join(directory, "local");
    delete process.env.XDG_DATA_HOME;
    onTestFinished(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    await mkdir(join(root, "resources", "icons"), { recursive: true });
    await cp(
      new URL("../../../resources/icons/256.png", import.meta.url),
      join(root, "resources", "icons", "256.png"),
    );
    os.installDesktop(root);
    const command = join(directory, "local", "bin", "projector.cmd");
    const silent = join(directory, "local", "bin", "projector.vbs");
    expect(await readFile(command, "utf8")).toMatch(/checkout with spaces/);
    const vbs = await readFile(silent, "utf8");
    expect(vbs).toMatch(/checkout with spaces/);
    expect(vbs).toMatch(/,\s*0,\s*False/);
    expect(existsSync(join(directory, "local", "icons", "projector.ico"))).toBe(true);
    const shortcut = join(
      directory,
      "roaming",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Projector.lnk",
    );
    expect(existsSync(shortcut)).toBe(true);
    const probe = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LINK); Write-Output $s.TargetPath; Write-Output $s.Arguments`,
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, LINK: shortcut },
      },
    );
    expect(probe).toMatch(/wscript\.exe/i);
    expect(probe).toMatch(/projector\.vbs/i);
  },
);

test(
  "macOS install writes a CLI command and an Applications .app for Spotlight/Raycast",
  { skip: process.platform !== "darwin" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-install-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const root = join(directory, "checkout with spaces");
    const home = join(directory, "home");
    const previousHome = process.env.HOME;
    process.env.HOME = home;
    onTestFinished(() => {
      process.env.HOME = previousHome;
    });
    await mkdir(join(root, "packages", "cli", "app"), { recursive: true });
    await mkdir(home);
    await cp(
      new URL("../../../resources/icons", import.meta.url),
      join(root, "resources", "icons"),
      {
        recursive: true,
      },
    );
    await writeFile(join(root, "package.json"), JSON.stringify({ version: "9.9.9" }));
    await writeFile(join(root, "packages", "cli", "app", "launch.ts"), "export {};\n");
    const facade = new URL("../modules/os/index.ts", import.meta.url).href;
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { os } from ${JSON.stringify(facade)};os.installDesktop(process.argv[1]);`,
        root,
      ],
      { env: { ...process.env, HOME: home } },
    );
    const command = join(home, ".local/bin/projector");
    const app = join(home, "Applications/Projector.app");
    const wrapper = await readFile(command, "utf8");
    expect(wrapper).toMatch(/checkout with spaces/);
    expect(wrapper).toMatch(/cli\/app\/launch\.ts/);
    expect(await readFile(join(app, "Contents/MacOS/Projector"), "utf8")).toContain(command);
    const plist = await readFile(join(app, "Contents/Info.plist"), "utf8");
    expect(plist).toMatch(/dev\.projector\.app/);
    expect(plist).toMatch(/9\.9\.9/);
    expect(existsSync(join(app, "Contents/Resources/Projector.icns"))).toBe(true);
  },
);

test(
  "Linux paths follow the user environment rather than a checkout or account",
  { skip: process.platform !== "linux" },
  () => {
    const previous = process.env.XDG_DATA_HOME;
    try {
      process.env.XDG_DATA_HOME = "/tmp/custom projector data";
      expect(os.dataHome()).toBe(process.env.XDG_DATA_HOME);
      expect(os.desktopPaths().applications).toBe("/tmp/custom projector data/applications");
    } finally {
      if (previous === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = previous;
    }
  },
);

test(
  "Linux process identity, family, cwd and restart wait use the same live process",
  { skip: process.platform !== "linux" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-process-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      cwd: directory,
      stdio: "ignore",
    });
    onTestFinished(() => child.kill());
    await once(child, "spawn");
    const identity = await os.processes.identity(child.pid);
    expect(identity).toBeTruthy();
    expect(
      (await os.processes.descendants(process.pid)).find((p) => p.pid === child.pid)?.started,
    ).toBe(identity);
    expect(await os.processes.workingDirectory(child.pid, "/fallback")).toBe(directory);
    await expect(os.processes.waitForExit(child.pid, 60)).rejects.toThrow(/не завершился/);
    const exited = once(child, "exit");
    child.kill();
    await exited;
    await os.processes.waitForExit(child.pid, 100);
    expect(await os.processes.identity(child.pid)).toBe(null);
    expect(await os.processes.workingDirectory(child.pid, "/fallback")).toBe("/fallback");
  },
);

test(
  "Linux move preserves both files on a collision and handles Unicode/space paths",
  { skip: process.platform !== "linux" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-move-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const source = join(directory, "источник файл");
    const target = join(directory, "назначение файл");
    await writeFile(source, "source");
    await writeFile(target, "target");
    await os.tools.moveNoReplace(source, target);
    expect(await readFile(source, "utf8")).toBe("source");
    expect(await readFile(target, "utf8")).toBe("target");
    await rm(target);
    await os.tools.moveNoReplace(source, target);
    expect(await readFile(target, "utf8")).toBe("source");
    await expect(readFile(source)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test(
  "desktop installation uses isolated XDG and keeps a relocated checkout with spaces executable",
  { skip: process.platform !== "linux" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "projector-os-install-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const root = join(directory, "checkout with spaces");
    const home = join(directory, "home");
    const data = join(directory, "xdg with spaces");
    await mkdir(join(root, "bin"), { recursive: true });
    await mkdir(home);
    await mkdir(join(root, "resources"));
    await cp(new URL("../../../resources/icons", import.meta.url), join(root, "resources/icons"), {
      recursive: true,
    });
    const marker = join(directory, "launched.json");
    await writeFile(
      join(root, "bin/projector"),
      `#!${process.execPath}\nimport { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(marker)},JSON.stringify(process.argv.slice(2)));\n`,
    );
    const facade = new URL("../modules/os/index.ts", import.meta.url).href;
    const env = { ...process.env, HOME: home, XDG_DATA_HOME: data };
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { os } from ${JSON.stringify(facade)};os.installDesktop(process.argv[1]);`,
        root,
      ],
      { env },
    );
    expect(await readlink(join(home, ".local/bin/projector"))).toBe(join(root, "bin/projector"));
    expect(await readFile(join(data, "applications/projector.desktop"), "utf8")).toMatch(
      /Exec="[^\n]*checkout with spaces[^\n]*"/,
    );
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    execFileSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(require.resolve("@zede/vio/register")).href,
        "--input-type=module",
        "-e",
        `import { os } from ${JSON.stringify(facade)};const catalog=await os.catalog();catalog.launchApplication("projector.desktop");`,
      ],
      { env },
    );
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        expect(JSON.parse(await readFile(marker, "utf8"))).toStrictEqual([]);
        return;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect.unreachable("GIO did not launch the relocated executable");
  },
);

test(
  "Windows palette resident accepts a second command and quits",
  // The CI runner has no GTK4 installation; a developer's Windows machine runs it.
  { skip: process.platform !== "win32" || process.env.CI === "true" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "projector-win-palette-"));
    const dataDirectory = join(root, "projector");
    const marker = join(root, "palette.log");
    const previousData = process.env.XDG_DATA_HOME;
    const previousPipe = process.env.PROJECTOR_LAUNCHER_PIPE;
    process.env.XDG_DATA_HOME = root;
    process.env.PROJECTOR_LAUNCHER_PIPE = `\\\\.\\pipe\\projector-test-${process.pid}-${Date.now()}`;
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const facade = pathToFileURL(join(process.cwd(), "packages/core/modules/os/index.ts")).href;
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(require.resolve("@zede/vio/register")).href,
        "--input-type=module",
        "-e",
        `import { appendFileSync } from "node:fs";
import { createOs } from ${JSON.stringify(facade)};
const marker = ${JSON.stringify(marker)};
const note = (line) => appendFileSync(marker, line + "\\n");
await createOs("win32").runDesktop("http://127.0.0.1:9", "show", {
  dataDirectory: ${JSON.stringify(dataDirectory)},
  async createPalette() {
    note("create");
    return {
      show: async () => note("show"),
      toggle: async () => note("toggle"),
      invokeSelected: async () => undefined,
      openPage() {},
      quitProjector: async () => undefined,
      restartProjector: async () => undefined,
      dispose() { note("dispose"); },
    };
  },
});`,
      ],
      { env },
    );
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk.toString();
    });
    onTestFinished(async () => {
      if (child.exitCode === null) child.kill();
      if (previousData === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = previousData;
      if (previousPipe === undefined) delete process.env.PROJECTOR_LAUNCHER_PIPE;
      else process.env.PROJECTOR_LAUNCHER_PIPE = previousPipe;
      await rm(root, { recursive: true, force: true });
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(errors.trim() || output.trim() || "палитра не ответила")),
        40000,
      );
      child.stdout.on("data", () => {
        if (!output.includes("READY")) return;
        clearTimeout(timer);
        resolve(undefined);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(errors.trim() || output.trim() || `палитра завершилась (${code})`));
      });
    });
    // The pipe keeps Windows' default DACL: nobody but the owner, SYSTEM and administrators may write.
    {
      const { runPowerShell } = await import("../modules/os/modules/windows/ps.ts");
      const { stdout } = await runPowerShell(
        `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class PipeHandle {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  public static SafeFileHandle Open(string path) { return CreateFile(path, 0x20000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }
}
"@
$handle = [PipeHandle]::Open($env:PIPE)
if ($handle.IsInvalid) { throw ('CreateFile failed: ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
$stream = New-Object System.IO.FileStream($handle, [System.IO.FileAccess]::Read, 1, $false)
$stream.GetAccessControl().GetAccessRules($true, $true, [System.Security.Principal.NTAccount]) | ForEach-Object { $_.IdentityReference.Value + '|' + $_.FileSystemRights + '|' + $_.AccessControlType }
$stream.Dispose()
`,
        { env: { PIPE: process.env.PROJECTOR_LAUNCHER_PIPE } },
      );
      const writers = stdout
        .trim()
        .split(/\r?\n/)
        .filter((line) => /Allow$/.test(line) && /Write|FullControl|Modify|CreateFiles/.test(line))
        .map((line) => line.split("|")[0]);
      for (const name of writers)
        expect(name, `writers of the pipe: ${writers}`).not.toMatch(
          /Everyone|Users|Anonymous|Authenticated/i,
        );
    }
    expect(await os.desktopPid("dev.projector.Launcher")).toBe(child.pid);
    const identityPath = join(dataDirectory, "launcher.identity.json");
    const identity = JSON.parse(await readFile(identityPath, "utf8"));
    expect(identity).toMatchObject({ pid: child.pid, started: expect.any(String) });
    expect(identity.started).not.toBe("");
    await os.runDesktop("http://127.0.0.1:9", "toggle", {
      dataDirectory,
      createPalette: async () => {
        throw new Error("вторая палитра не создаётся");
      },
    });
    // Quit replies READY before the resident process exits — arm the waiter first.
    const exited = once(child, "exit");
    await os.runDesktop("http://127.0.0.1:9", "quit", {
      dataDirectory,
      createPalette: async () => {
        throw new Error("палитра не создаётся");
      },
    });
    const [code] = await exited;
    expect(code).toBe(0);
    expect(await readFile(marker, "utf8")).toBe("create\nshow\ntoggle\ndispose\n");
    expect(await os.desktopPid("dev.projector.Launcher")).toBeUndefined();
    expect(existsSync(identityPath)).toBe(false);
  },
);
