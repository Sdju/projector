import {
  providerModelCapabilityTitle,
  providerModelKindOf,
  formatContextWindow,
  formatProviderModelPrice,
  providerModelModalityTitle,
} from "@ai-projector/core/modules/providers/catalog/index.ts";
import type {
  ModelPrice,
  ProviderModelCapability,
  ProviderModelInfo,
  ProviderModelKind,
  ProviderModelModality,
} from "./types.ts";

export interface ModelRow {
  id: string;
  alias: string;
  contextTokens?: number;
  price?: ModelPrice;
  thinking?: boolean;
  on: boolean;
  /** What the provider catalog says about this id; absent for unknown custom models. */
  info?: ProviderModelInfo;
  /** The same in the shape the list renders: kind, modalities, window, tariff, abilities. */
  facts?: ModelFacts;
}

export type ModelSortKey = "default" | "name" | "price-asc" | "context-desc";

export interface ModelListFilter {
  query: string;
  chatOnly: boolean;
  capabilities: ProviderModelCapability[];
  freeOnly: boolean;
}

/** Pictograms for the facts line; the text lives in the tooltip and the accessible name. */
const CAPABILITY_ICONS: Record<ProviderModelCapability, string> = {
  tools: "wrench",
  reasoning: "brain",
  json: "braces",
  vision: "eye",
  "audio-input": "audio-lines",
  "video-input": "video",
};
const MODALITY_ICONS: Record<ProviderModelModality, string> = {
  text: "type",
  image: "image",
  audio: "audio-lines",
  video: "video",
  vector: "binary",
};
const KIND_ICONS: Record<ProviderModelKind, string> = {
  chat: "message-square",
  image: "image",
  speech: "volume-2",
  transcription: "mic",
  video: "video",
  embedding: "boxes",
  rerank: "list-ordered",
  other: "circle-question-mark",
};
export const capabilityIcon = (item: ProviderModelCapability) => CAPABILITY_ICONS[item];
export const CAPABILITY_LEGEND = Object.keys(CAPABILITY_ICONS) as ProviderModelCapability[];
export const modalityIcon = (item: ProviderModelModality) => MODALITY_ICONS[item];
export const kindIcon = (item: ProviderModelKind) => KIND_ICONS[item];

export interface ModelFacts {
  kind: ProviderModelKind;
  input: ProviderModelModality[];
  output: ProviderModelModality[];
  context?: string;
  price?: string;
  priceNote?: string;
  capabilities: ProviderModelCapability[];
}

/** Everything the list shows about a model, ready for pictograms and one compact line. */
export function modelFacts(info: ProviderModelInfo | undefined): ModelFacts | undefined {
  if (!info) return undefined;
  return {
    kind: providerModelKindOf(info),
    input: info.input ?? [],
    output: info.output ?? [],
    ...(info.contextTokens ? { context: formatContextWindow(info.contextTokens) } : {}),
    ...(info.price
      ? { price: formatProviderModelPrice(info.price, info.currency) }
      : info.priceNote
        ? { priceNote: info.priceNote }
        : {}),
    capabilities: info.capabilities ?? [],
  };
}

/** A tooltip for the input and output of a model: «вход: текст + изображение». */
export function modalityTitle(side: "вход" | "выход", item: ProviderModelModality): string {
  return `${side}: ${providerModelModalityTitle(item)}`;
}

/** Compact context window string from user override or catalog passport. */
export function effectiveContextLabel(row: ModelRow): string | undefined {
  if (row.on && row.contextTokens) return formatContextWindow(row.contextTokens);
  return row.facts?.context;
}

/** Compact tariff string from user override or catalog passport. */
export function effectivePriceLabel(row: ModelRow): string | undefined {
  if (row.on && row.price && row.price.input !== undefined && row.price.output !== undefined) {
    return formatProviderModelPrice(
      {
        input: row.price.input,
        output: row.price.output,
        ...(row.price.cacheRead !== undefined ? { cacheRead: row.price.cacheRead } : {}),
      },
      row.info?.currency,
    );
  }
  return row.facts?.price;
}

export function effectiveContextTokens(row: ModelRow): number | undefined {
  return (row.on ? row.contextTokens : undefined) ?? row.info?.contextTokens;
}

export function effectiveInputPrice(row: ModelRow): number | undefined {
  const manual = row.on ? row.price?.input : undefined;
  return manual !== undefined ? manual : row.info?.price?.input;
}

export function isFreeModel(row: ModelRow): boolean {
  const price = row.on && row.price?.input !== undefined ? row.price : row.info?.price;
  return price !== undefined && price.input === 0 && (price.output ?? 0) === 0;
}

/** True when a registered model has non-default overrides worth signaling in the compact row. */
export function hasCustomOverrides(row: ModelRow): boolean {
  if (!row.on) return false;
  if (row.alias.trim() && row.alias.trim() !== row.id) return true;
  if (row.thinking === false) return true;
  if (row.contextTokens && row.contextTokens !== row.info?.contextTokens) return true;
  if (
    row.price &&
    (row.price.input !== row.info?.price?.input ||
      row.price.output !== row.info?.price?.output ||
      row.price.cacheRead !== row.info?.price?.cacheRead)
  ) {
    return true;
  }
  return false;
}

export function matchesModelFilter(row: ModelRow, filter: ModelListFilter): boolean {
  if (filter.chatOnly && row.info && providerModelKindOf(row.info) !== "chat") return false;
  if (filter.freeOnly && !isFreeModel(row)) return false;
  if (filter.capabilities.length > 0) {
    const caps = row.info?.capabilities ?? [];
    if (!filter.capabilities.every((cap) => caps.includes(cap))) return false;
  }
  const needle = filter.query.trim().toLowerCase();
  if (!needle) return true;
  return (
    row.id.toLowerCase().includes(needle) ||
    row.alias.toLowerCase().includes(needle) ||
    Boolean(row.info?.description?.toLowerCase().includes(needle)) ||
    Boolean(
      row.info?.capabilities?.some((cap) => providerModelCapabilityTitle(cap).includes(needle)),
    )
  );
}

/** Chat models first: media and embeddings are visible but do not drown the list. */
const KIND_ORDER = {
  chat: 0,
  image: 1,
  transcription: 2,
  speech: 3,
  video: 4,
  embedding: 5,
  rerank: 6,
  other: 7,
} as const;
export function kindRank(info: ProviderModelInfo | undefined): number {
  return info ? KIND_ORDER[providerModelKindOf(info)] : KIND_ORDER.other;
}

export function compareModelRows(left: ModelRow, right: ModelRow, sort: ModelSortKey): number {
  if (sort === "name") {
    return left.id.localeCompare(right.id);
  }
  if (sort === "price-asc") {
    const lp = effectiveInputPrice(left);
    const rp = effectiveInputPrice(right);
    if (lp !== undefined && rp !== undefined && lp !== rp) return lp - rp;
    if (lp !== undefined && rp === undefined) return -1;
    if (lp === undefined && rp !== undefined) return 1;
    return left.id.localeCompare(right.id);
  }
  if (sort === "context-desc") {
    const lc = effectiveContextTokens(left);
    const rc = effectiveContextTokens(right);
    if (lc !== undefined && rc !== undefined && lc !== rc) return rc - lc;
    if (lc !== undefined && rc === undefined) return -1;
    if (lc === undefined && rc !== undefined) return 1;
    return left.id.localeCompare(right.id);
  }
  // default: chat first, then preserve natural order (registered first, then catalog)
  return kindRank(left.info) - kindRank(right.info);
}
