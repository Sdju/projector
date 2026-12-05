export const PRESET_FIELD_TYPES = [
  { value: "text", label: "Текст" },
  { value: "textarea", label: "Многострочный текст" },
  { value: "radio", label: "Выбор одного (радио)" },
  { value: "checks", label: "Выбор нескольких (чекбоксы)" },
  { value: "select", label: "Выпадающий список" },
  { value: "segmented", label: "Переключатель" },
  { value: "switch", label: "Флажок (да/нет)" },
  { value: "number", label: "Число" },
  { value: "slider", label: "Ползунок" },
  { value: "date", label: "Дата" },
  { value: "time", label: "Время" },
] as const;

export type PresetFieldType = (typeof PRESET_FIELD_TYPES)[number]["value"];

const KNOWN_TYPES = new Set<string>(PRESET_FIELD_TYPES.map((item) => item.value));

export const OPTION_FIELD_TYPES = new Set<PresetFieldType>([
  "radio",
  "checks",
  "select",
  "segmented",
]);

export const NUMERIC_FIELD_TYPES = new Set<PresetFieldType>(["number", "slider"]);

export interface PresetFormField {
  id: string;
  type: PresetFieldType;
  name: string;
  label: string;
  placeholder: string;
  hint: string;
  options: string[];
  initial?: string | string[] | number | boolean;
  rows?: number;
  min?: number;
  max?: number;
  step?: number;
  unit: string;
  required: boolean;
}

export interface PresetFormModel {
  tag: "IntelligentForm" | "Form";
  summary: string;
  submit: string;
  fields: PresetFormField[];
}

export type ParsePresetFormResult =
  | { ok: true; model: PresetFormModel }
  | { ok: false; reason: string };

let nextFieldUid = 1;
export function createPresetField(partial: Partial<PresetFormField> = {}): PresetFormField {
  const uid = nextFieldUid++;
  return {
    id: partial.id ?? `f-${uid}`,
    type: partial.type ?? "text",
    name: partial.name ?? `field_${uid}`,
    label: partial.label ?? "",
    placeholder: partial.placeholder ?? "",
    hint: partial.hint ?? "",
    options: partial.options ? [...partial.options] : [],
    initial: partial.initial,
    rows: partial.rows,
    min: partial.min,
    max: partial.max,
    step: partial.step,
    unit: partial.unit ?? "",
    required: partial.required === true,
  };
}

/** Parses simple Vue attribute bindings (strings, numbers, booleans, string arrays) without eval. */
function parseSimpleLiteral(raw: string): unknown {
  const s = raw.trim();
  if (!s) return undefined;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2)
  ) {
    return unescapeQuoted(s.slice(1, -1), s[0]!);
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    return parseStringArray(s.slice(1, -1));
  }
  return undefined;
}

function unescapeQuoted(body: string, quote: string): string {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === "\\" && i + 1 < body.length) {
      const next = body[++i]!;
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === quote || next === "\\") out += next;
      else out += next;
    } else {
      out += ch;
    }
  }
  return out;
}

function parseStringArray(inner: string): string[] | undefined {
  const items: string[] = [];
  let i = 0;
  const len = inner.length;
  while (i < len) {
    while (i < len && /[\s,]/.test(inner[i]!)) i++;
    if (i >= len) break;
    const quote = inner[i]!;
    if (quote !== "'" && quote !== '"') return undefined;
    i++;
    let buf = "";
    let closed = false;
    while (i < len) {
      const ch = inner[i++]!;
      if (ch === "\\" && i < len) {
        buf += inner[i++]!;
      } else if (ch === quote) {
        closed = true;
        break;
      } else {
        buf += ch;
      }
    }
    if (!closed) return undefined;
    items.push(buf);
  }
  return items;
}

function decodeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

interface ParsedAttr {
  name: string;
  bound: boolean;
  value: string | true;
}

function parseAttributes(raw: string): ParsedAttr[] | undefined {
  const attrs: ParsedAttr[] = [];
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && /\s/.test(raw[i]!)) i++;
    if (i >= len) break;
    let bound = false;
    if (raw[i] === ":") {
      bound = true;
      i++;
    }
    const start = i;
    while (i < len && /[A-Za-z0-9_-]/.test(raw[i]!)) i++;
    const name = raw.slice(start, i);
    if (!name) return undefined;
    while (i < len && /\s/.test(raw[i]!)) i++;
    if (raw[i] !== "=") {
      attrs.push({ name, bound, value: true });
      continue;
    }
    i++;
    while (i < len && /\s/.test(raw[i]!)) i++;
    const quote = raw[i];
    if (quote !== '"' && quote !== "'") return undefined;
    i++;
    const valStart = i;
    while (i < len && raw[i] !== quote) i++;
    if (i >= len) return undefined;
    const value = decodeHtml(raw.slice(valStart, i));
    i++;
    attrs.push({ name, bound, value });
  }
  return attrs;
}

const KNOWN_FIELD_ATTRS = new Set([
  "type",
  "name",
  "label",
  "placeholder",
  "hint",
  "options",
  "initial",
  "rows",
  "min",
  "max",
  "step",
  "unit",
  "required",
]);

/**
 * Parses standard `<IntelligentForm>` / `<Form>` preset markup into a structured visual model.
 * Any markup with `<script>` or custom nested elements returns `ok: false` so raw code is preserved.
 */
export function parsePresetForm(markup: string): ParsePresetFormResult {
  const trimmed = markup.trim();
  if (!trimmed) {
    return {
      ok: true,
      model: { tag: "IntelligentForm", summary: "", submit: "", fields: [] },
    };
  }
  if (/<script\b/i.test(trimmed)) {
    return { ok: false, reason: "Форма содержит <script> — редактируйте в режиме кода." };
  }
  const rootMatch = trimmed.match(/^<(IntelligentForm|Form)\b([^>]*)>([\s\S]*)<\/\1>$/);
  if (!rootMatch) {
    return {
      ok: false,
      reason:
        "Корневой тег отличается от <IntelligentForm> или <Form> — редактируйте в режиме кода.",
    };
  }
  const tag = rootMatch[1] as "IntelligentForm" | "Form";
  const rootAttrs = parseAttributes(rootMatch[2] ?? "");
  if (!rootAttrs) return { ok: false, reason: "Не удалось разобрать атрибуты формы." };

  let summary = "";
  let submit = "";
  for (const attr of rootAttrs) {
    if (attr.bound || typeof attr.value !== "string") {
      return {
        ok: false,
        reason: "Форма использует динамические привязки — редактируйте в режиме кода.",
      };
    }
    if (attr.name === "summary") summary = attr.value;
    else if (attr.name === "submit") submit = attr.value;
    else return { ok: false, reason: `Нестандартный атрибут формы «${attr.name}».` };
  }

  let body = (rootMatch[3] ?? "").trim();
  // Allow a trailing `<Button submit ...>Label</Button>` inside `<Form>`.
  if (tag === "Form") {
    const btnMatch = body.match(/<Button\b([^>]*)>([^<]*)<\/Button>\s*$/);
    if (btnMatch) {
      const btnAttrs = parseAttributes(btnMatch[1] ?? "");
      if (btnAttrs?.some((a) => a.name === "submit")) {
        submit = (btnMatch[2] ?? "").trim();
        const sumAttr = btnAttrs.find((a) => a.name === "summary" && typeof a.value === "string");
        if (sumAttr && typeof sumAttr.value === "string" && !summary) summary = sumAttr.value;
        body = body.slice(0, btnMatch.index).trim();
      }
    }
  }

  const fields: PresetFormField[] = [];
  let cursor = 0;
  const fieldPattern = /<Field\b([^>]*?)(?:\/>|><\/Field>)/g;
  for (;;) {
    while (cursor < body.length && /\s/.test(body[cursor]!)) cursor++;
    if (cursor >= body.length) break;
    fieldPattern.lastIndex = cursor;
    const match = fieldPattern.exec(body);
    if (!match || match.index !== cursor) {
      return {
        ok: false,
        reason:
          "Форма содержит дополнительные элементы кроме <Field> — редактируйте в режиме кода.",
      };
    }
    const attrs = parseAttributes(match[1] ?? "");
    if (!attrs) return { ok: false, reason: "Не удалось разобрать атрибуты поля." };
    const field = createPresetField({ name: "" });
    for (const attr of attrs) {
      if (!KNOWN_FIELD_ATTRS.has(attr.name)) {
        return { ok: false, reason: `Поле использует нестандартный атрибут «${attr.name}».` };
      }
      const val =
        attr.bound && typeof attr.value === "string" ? parseSimpleLiteral(attr.value) : attr.value;
      if (attr.bound && val === undefined) {
        return {
          ok: false,
          reason: `Сложное выражение в :${attr.name} — редактируйте в режиме кода.`,
        };
      }
      switch (attr.name) {
        case "type":
          if (typeof val !== "string" || !KNOWN_TYPES.has(val)) {
            return { ok: false, reason: `Неизвестный тип поля «${String(val)}».` };
          }
          field.type = val as PresetFieldType;
          break;
        case "name":
          if (typeof val === "string") field.name = val;
          break;
        case "label":
          if (typeof val === "string") field.label = val;
          break;
        case "placeholder":
          if (typeof val === "string") field.placeholder = val;
          break;
        case "hint":
          if (typeof val === "string") field.hint = val;
          break;
        case "unit":
          if (typeof val === "string") field.unit = val;
          break;
        case "required":
          field.required = val === true || val === "true";
          break;
        case "options":
          if (!Array.isArray(val))
            return { ok: false, reason: "options должен быть массивом строк." };
          field.options = val.map(String);
          break;
        case "initial":
          if (
            typeof val === "string" ||
            typeof val === "number" ||
            typeof val === "boolean" ||
            Array.isArray(val)
          ) {
            field.initial = Array.isArray(val) ? val.map(String) : val;
          }
          break;
        case "rows":
        case "min":
        case "max":
        case "step": {
          const num = typeof val === "number" ? val : Number(val);
          if (Number.isFinite(num)) field[attr.name] = num;
          break;
        }
      }
    }
    fields.push(field);
    cursor = fieldPattern.lastIndex;
  }

  return { ok: true, model: { tag, summary, submit, fields } };
}
