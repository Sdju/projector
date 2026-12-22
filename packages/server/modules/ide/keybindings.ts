import { parseKeybindings } from "@ai-projector/core/modules/ide/index.ts";
import { settingsSection, settingsFile } from "../settings-store/index.ts";

const section = settingsSection("keybindings", (raw = []) => parseKeybindings(raw));

export async function readKeybindings() {
  return { path: settingsFile(), bindings: await section.read() };
}

export async function writeKeybindings(value: unknown) {
  const bindings = parseKeybindings(value);
  return { path: settingsFile(), bindings: await section.set(bindings) };
}
