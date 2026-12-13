import type { WorkflowInputSchema } from "@ai-projector/core/modules/workflows/index.ts";

type InputKind =
  | "object"
  | "array"
  | "string"
  | "textarea"
  | "number"
  | "integer"
  | "boolean"
  | "choice"
  | "json";

export interface WorkflowInputDraft {
  key: number;
  name: string;
  schema: WorkflowInputSchema;
  kind: InputKind;
  optional: boolean;
  enabled: boolean;
  value: string | number | boolean;
  choices: unknown[];
  children: WorkflowInputDraft[];
  extra: Record<string, unknown>;
}

let nextId = 0;

export function asInputSchema(
  schema: WorkflowInputSchema | boolean | undefined,
): WorkflowInputSchema {
  return typeof schema === "object" ? schema : {};
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function kindOf(schema: WorkflowInputSchema, value: unknown, choices: unknown[]): InputKind {
  if (choices.length && choices.every((item) => item === null || typeof item !== "object")) {
    return value === undefined || choices.includes(value) ? "choice" : "json";
  }
  if (schema.$ref || schema.anyOf || schema.oneOf || schema.allOf) return "json";
  const type = schema.type;
  if (type === "object" && schema.properties && (value === undefined || objectValue(value)))
    return "object";
  if (
    type === "array" &&
    typeof schema.items === "object" &&
    !schema.prefixItems &&
    (value === undefined || Array.isArray(value))
  )
    return "array";
  if (type === "number" || type === "integer")
    return value === undefined || typeof value === "number" ? type : "json";
  if (
    type === "string" &&
    schema["x-projector-control"] === "textarea" &&
    (value === undefined || typeof value === "string")
  )
    return "textarea";
  if (type === "boolean" || type === "string")
    return value === undefined || typeof value === type ? type : "json";
  return "json";
}

export function makeInputDraft(
  name: string,
  schema: WorkflowInputSchema,
  required: boolean,
  input?: unknown,
  defaults = true,
): WorkflowInputDraft {
  const value = input === undefined && defaults ? schema.default : input;
  const choices = schema.enum ?? (Object.hasOwn(schema, "const") ? [schema.const] : []);
  const kind = kindOf(schema, value, choices);
  const object = objectValue(value);
  const properties = kind === "object" ? Object.entries(schema.properties ?? {}) : [];
  const children = properties.map(([key, item]) =>
    makeInputDraft(
      key,
      asInputSchema(item),
      schema.required?.includes(key) ?? false,
      object && Object.hasOwn(object, key) ? object[key] : undefined,
      defaults,
    ),
  );
  if (kind === "array" && Array.isArray(value)) {
    children.push(
      ...value.map((item, index) =>
        makeInputDraft(String(index + 1), asInputSchema(schema.items), true, item, defaults),
      ),
    );
  }
  const extra = Object.fromEntries(
    Object.entries(object ?? {}).filter(([key]) => !Object.hasOwn(schema.properties ?? {}, key)),
  );
  return {
    key: nextId++,
    name,
    schema,
    kind,
    optional: !required && (value === undefined || !Object.hasOwn(schema, "default")),
    enabled: required || value !== undefined,
    choices,
    children,
    extra,
    value:
      kind === "boolean"
        ? value === true
        : kind === "choice"
          ? value === undefined
            ? ""
            : String(choices.indexOf(value))
          : kind === "json"
            ? (JSON.stringify(value, null, 2) ?? "")
            : typeof value === "string" || typeof value === "number"
              ? String(value)
              : "",
  };
}

export function readInputDraft(draft: WorkflowInputDraft, path = draft.name): unknown {
  if (!draft.enabled) return undefined;
  switch (draft.kind) {
    case "object":
      return {
        ...draft.extra,
        ...Object.fromEntries(
          draft.children
            .filter((field) => field.enabled)
            .map((field) => [field.name, readInputDraft(field, `${path} · ${field.name}`)]),
        ),
      };
    case "array":
      if (draft.children.length < (draft.schema.minItems ?? 0))
        throw new Error(`${path}: добавьте не менее ${draft.schema.minItems} элементов.`);
      return draft.children.map((item, index) => readInputDraft(item, `${path} · ${index + 1}`));
    case "choice":
      if (draft.value === "") throw new Error(`${path}: выберите значение.`);
      return draft.choices[Number(draft.value)];
    case "number":
    case "integer":
      if (draft.value === "" || !Number.isFinite(Number(draft.value)))
        throw new Error(`${path}: введите число.`);
      return Number(draft.value);
    case "json":
      return readInputJson(String(draft.value), path);
    default:
      return draft.value;
  }
}

export function readInputJson(raw: string, label = "Входные данные"): unknown {
  const text = raw.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: проверьте кавычки, скобки и запятые в JSON.`);
  }
}

export function findInputDraft(
  draft: WorkflowInputDraft | undefined,
  key: unknown,
): WorkflowInputDraft | undefined {
  if (!draft?.enabled) return;
  if (draft.key === key) return draft;
  for (const child of draft.children) {
    const match = findInputDraft(child, key);
    if (match) return match;
  }
}
