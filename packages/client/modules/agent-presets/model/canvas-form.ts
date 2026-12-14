const FIELD_TYPES = new Set([
  "text",
  "textarea",
  "number",
  "slider",
  "select",
  "radio",
  "checks",
  "switch",
  "date",
  "time",
  "segmented",
]);
const CHOICE_TYPES = new Set(["select", "radio", "checks", "segmented"]);
const NAME = /^[a-zA-Z0-9_-]{1,80}$/;
const FIELD_OPEN = /<Field(?=[\s/>])/gi;
const ATTR =
  /(?:(?:[:@])?([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')|([A-Za-z_][\w-]*)(?=[\s/>]|$))/g;

export type PresetCanvasField = {
  name: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "number"
    | "slider"
    | "select"
    | "radio"
    | "checks"
    | "switch"
    | "date"
    | "time"
    | "segmented";
  required?: boolean;
  initial?: string | number | boolean | string[];
  hint?: string;
  placeholder?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
};

function clipLabel(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 200) : "";
}

function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(quot|apos|#39|lt|gt|amp);/g, (entity) => {
    switch (entity) {
      case "&quot;":
        return '"';
      case "&apos;":
      case "&#39;":
        return "'";
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&amp;":
        return "&";
      default:
        return entity;
    }
  });
}

function unescapeString(raw: string): string {
  return raw.replace(/\\([\\'"nrt])/g, (_, ch: string) =>
    ch === "n" ? "\n" : ch === "r" ? "\r" : ch === "t" ? "\t" : ch,
  );
}

function parseLiteral(raw: string): unknown {
  const source = raw.trim();
  if (!source || source === "undefined") return undefined;
  if (source === "true") return true;
  if (source === "false") return false;
  if (source === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(source)) return Number(source);
  const quote = source[0];
  if ((quote === "'" || quote === '"') && source.endsWith(quote) && source.length >= 2) {
    return unescapeString(source.slice(1, -1));
  }
  if (source.startsWith("[") && source.endsWith("]")) {
    const items: unknown[] = [];
    let inner = source.slice(1, -1).trim();
    while (inner) {
      let depth = 0;
      let inQuote: string | undefined;
      let end = inner.length;
      for (let i = 0; i < inner.length; i++) {
        const ch = inner[i]!;
        if (inQuote) {
          if (ch === "\\" && i + 1 < inner.length) i++;
          else if (ch === inQuote) inQuote = undefined;
          continue;
        }
        if (ch === "'" || ch === '"') inQuote = ch;
        else if (ch === "[" || ch === "{") depth++;
        else if (ch === "]" || ch === "}") depth--;
        else if (ch === "," && depth === 0) {
          end = i;
          break;
        }
      }
      const piece = inner.slice(0, end).trim();
      if (piece) items.push(parseLiteral(piece));
      inner = inner.slice(end + 1).trim();
    }
    return items;
  }
  return undefined;
}

/** Extracts raw attribute slices from `<Field ...>` tags, respecting quotes containing `>`. */
function fieldTagBodies(form: string): string[] {
  const bodies: string[] = [];
  FIELD_OPEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FIELD_OPEN.exec(form))) {
    const start = match.index + match[0].length;
    let inQuote: string | undefined;
    let end = -1;
    for (let i = start; i < form.length; i++) {
      const ch = form[i]!;
      if (inQuote) {
        if (ch === inQuote) inQuote = undefined;
        continue;
      }
      if (ch === '"' || ch === "'") inQuote = ch;
      else if (ch === ">") {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    const raw = form.slice(start, end);
    bodies.push(raw.endsWith("/") ? raw.slice(0, -1) : raw);
    FIELD_OPEN.lastIndex = end + 1;
  }
  return bodies;
}

function attrsOf(raw: string): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  ATTR.lastIndex = 0;
  for (const match of raw.matchAll(ATTR)) {
    const flag = match[4];
    if (flag) {
      attrs[flag] = true;
      continue;
    }
    const name = match[1];
    if (!name) continue;
    const text = decodeHtmlEntities(match[2] ?? match[3] ?? "");
    attrs[name] = match[0].trimStart().startsWith(":") ? parseLiteral(text) : text;
  }
  return attrs;
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.map((item) => clipLabel(item)).filter(Boolean);
  return items.length ? items.slice(0, 100) : undefined;
}

function parseNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const num = Number(value.trim());
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function fieldOf(attrs: Record<string, unknown>): PresetCanvasField | undefined {
  const name = clipLabel(attrs.name);
  if (!NAME.test(name) || Object.hasOwn(Object.prototype, name) || name === "prototype") {
    return undefined;
  }
  const typeRaw = clipLabel(attrs.type) || "text";
  if (!FIELD_TYPES.has(typeRaw)) return undefined;
  const type = typeRaw as PresetCanvasField["type"];
  const label = clipLabel(attrs.label) || name;
  const options = asStringList(attrs.options);
  if (CHOICE_TYPES.has(type) && !options) return undefined;
  const field: PresetCanvasField = { name, label, type };
  if (attrs.required === true || attrs.required === "" || attrs.required === "true") {
    field.required = true;
  }
  const initial = attrs.initial;
  if (type === "checks") {
    const list = asStringList(initial);
    if (list) field.initial = list;
  } else if (type === "switch") {
    const flag = parseBoolean(initial);
    if (flag !== undefined) field.initial = flag;
  } else if (type === "number" || type === "slider") {
    const num = parseNumber(initial);
    if (num !== undefined) field.initial = num;
  } else if (typeof initial === "string") {
    const text = initial.slice(0, 64_000);
    if (text) field.initial = text;
  }
  const hint = clipLabel(attrs.hint);
  const placeholder = clipLabel(attrs.placeholder);
  if (hint) field.hint = hint;
  if (placeholder) field.placeholder = placeholder;
  if (options) field.options = options;
  const min = parseNumber(attrs.min);
  const max = parseNumber(attrs.max);
  const step = parseNumber(attrs.step);
  if (min !== undefined) field.min = min;
  if (max !== undefined) field.max = max;
  if (step !== undefined && step > 0) field.step = step;
  return field;
}

/** Maps `<Field>` tags from a preset Vue form onto Canvas workflow fields. */
export function canvasFieldsFromPresetForm(form?: string): PresetCanvasField[] {
  if (!form?.trim()) return [];
  const fields: PresetCanvasField[] = [];
  const seen = new Set<string>();
  for (const body of fieldTagBodies(form)) {
    const field = fieldOf(attrsOf(body));
    if (!field || seen.has(field.name)) continue;
    seen.add(field.name);
    fields.push(field);
    if (fields.length === 32) break;
  }
  return fields;
}
