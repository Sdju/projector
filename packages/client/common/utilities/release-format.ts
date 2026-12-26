import { formatByteSize } from "@ai-projector/core/modules/workspace/index.ts";
import { countRu } from "./plural.ts";

/** Bytes as `8 Б`, `1,2 КБ`, `3,4 МБ`; null means the host did not report a size. */
export function sizeLabel(value: number | null): string {
  return formatByteSize(value);
}

/** Download count with a Russian noun; null means the host does not report it. */
export function downloadsLabel(value: number | null): string {
  return value === null ? "" : countRu(value, "скачивание", "скачивания", "скачиваний");
}
