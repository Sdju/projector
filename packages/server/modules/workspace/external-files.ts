import { externalLocation } from "../workspace-image/index.ts";
export { readExternalImage } from "../workspace-image/index.ts";
import { previewProjectFile, readProjectImage } from "./files.ts";

export async function previewExternalFile(value: string, options: { ask?: boolean } = {}) {
  const { path, root, name } = await externalLocation(value);
  if (/\.(?:png|jpe?g|gif|webp|avif)$/i.test(name)) {
    await readProjectImage(root, name);
    return { path, content: "", image: true };
  }
  return { ...(await previewProjectFile(root, name, options)), path };
}
