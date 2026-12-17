import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  closeWindow,
  findWindow,
  foregroundWindow,
  hideWindow,
  placeWindow,
  showWindow,
} from "./hwnd.ts";

const BROWSERS = [
  join(
    process.env.ProgramFiles || "C:\\Program Files",
    "Google",
    "Chrome",
    "Application",
    "chrome.exe",
  ),
  join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
  join(
    process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    "Microsoft",
    "Edge",
    "Application",
    "msedge.exe",
  ),
  join(
    process.env.ProgramFiles || "C:\\Program Files",
    "Microsoft",
    "Edge",
    "Application",
    "msedge.exe",
  ),
  join(
    process.env.ProgramFiles || "C:\\Program Files",
    "BraveSoftware",
    "Brave-Browser",
    "Application",
    "brave.exe",
  ),
  join(
    process.env.LOCALAPPDATA || "",
    "BraveSoftware",
    "Brave-Browser",
    "Application",
    "brave.exe",
  ),
];

function findBrowser(): string | null {
  return BROWSERS.find((path) => path && existsSync(path)) ?? null;
}

function spawnDetached(bin: string, args: string[], env?: NodeJS.ProcessEnv): void {
  const child = spawn(bin, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: env ? { ...process.env, ...env } : process.env,
  });
  child.unref();
}

function openDefault(url: string): void {
  if (!/^https?:\/\//i.test(url)) throw new Error("Можно открыть только http(s)-адрес");
  // The address travels in the environment: it is never parsed as PowerShell source.
  spawnDetached(
    "powershell.exe",
    [
      "-NoProfile",
      "-WindowStyle",
      "Hidden",
      "-Command",
      "Start-Process -FilePath $env:PROJECTOR_URL",
    ],
    { PROJECTOR_URL: url },
  );
}

export function openBrowser(url: string): void {
  openDefault(url);
}

/**
 * Explorer parses its own command line: `/select,` without quoting a plain path is not
 * recognized (it opens Documents or This PC instead). The whole argument is passed verbatim
 * as `/select,"C:\path"`. A drive or UNC root cannot be selected in a parent, so it is opened.
 */
export function explorerRevealTarget(path: string): string {
  if (/["\0]/.test(path)) throw new Error("Некорректный путь");
  return path.endsWith("\\") ? `"${path}"` : `/select,"${path}"`;
}

/** Selects the entry in Explorer. */
export async function revealInFileManager(path: string): Promise<void> {
  const target = explorerRevealTarget(path);
  await new Promise<void>((resolve, reject) => {
    const child = spawn("explorer.exe", [target], {
      detached: true,
      stdio: "ignore",
      // hide mode is inherited through STARTUPINFO: with windowsHide Explorer opens an
      // invisible window, even though the process starts successfully.
      windowsHide: false,
      windowsVerbatimArguments: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export function openWindow(url: string): void {
  const browser = findBrowser();
  if (browser) {
    spawnDetached(browser, [`--app=${url}`]);
    return;
  }
  openDefault(url);
}

export async function focusAppWindow(appClass: string): Promise<boolean> {
  const hwnd = await findWindow(appClass);
  if (!hwnd) return false;
  await showWindow(hwnd);
  return true;
}

export async function openOrFocusApp(
  url: string,
  appClass: string,
  profile: string,
): Promise<void> {
  if (await focusAppWindow(appClass)) return;
  mkdirSync(profile, { recursive: true });
  const browser = findBrowser();
  if (!browser) {
    openDefault(url);
    return;
  }
  spawnDetached(browser, [
    `--app=${url}`,
    `--user-data-dir=${profile}`,
    `--class=${appClass}`,
    "--no-first-run",
    "--no-default-browser-check",
  ]);
}

export async function hidePalette(appClass: string): Promise<void> {
  const hwnd = await findWindow(appClass);
  if (hwnd) await hideWindow(hwnd);
}

export async function openWebPalette(
  url: string,
  toggle: boolean,
  appClass: string,
  profile: string,
): Promise<void> {
  const hwnd = await findWindow(appClass);
  if (hwnd) {
    const active = await foregroundWindow(appClass);
    if (toggle && active === hwnd) await hidePalette(appClass);
    else await showWindow(hwnd);
    return;
  }
  const browser = findBrowser();
  if (!browser) throw new Error("Не найден Chromium-совместимый браузер; выберите режим браузера");
  mkdirSync(profile, { recursive: true });
  spawnDetached(browser, [
    `--app=${url}?surface=window`,
    `--user-data-dir=${profile}`,
    `--class=${appClass}`,
    "--window-size=660,500",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
  ]);
}

export async function closePalette(appClass: string): Promise<void> {
  const hwnd = await findWindow(appClass);
  if (hwnd) await closeWindow(hwnd);
}

export async function activateWindow(id: number | bigint): Promise<void> {
  await showWindow(String(id));
}

function windowHandle(handle: unknown): number | bigint | null {
  if (typeof handle === "bigint" || typeof handle === "number") return handle > 0 ? handle : null;
  const value = Number(handle);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Win32 foreground rules ignore a plain present(); raise the HWND explicitly. */
export async function activateSurface(surface: object): Promise<void> {
  try {
    const { default: GdkWin32 } = await import("gi:GdkWin32-4.0");
    const Win32Surface = (GdkWin32 as { Win32Surface?: abstract new () => object }).Win32Surface;
    if (!Win32Surface || !(surface instanceof Win32Surface)) return;
    const handle = windowHandle((surface as { getHandle(): unknown }).getHandle());
    if (handle !== null) await placeWindow(String(handle));
  } catch {
    /* The surface is not a Win32 window yet. */
  }
}
