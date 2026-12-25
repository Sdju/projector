import type { WidgetDefinition } from "./index.ts";

const GROUPS: Record<WidgetDefinition["group"], string> = {
  layout: "Layout",
  data: "Data",
  form: "Forms",
  action: "Actions",
  project: "Project widgets",
};

/** Full metadata for on-demand `describe()` calls. */
export function describeDefinition(definition: WidgetDefinition): string[] {
  const props = Object.entries(definition.props ?? {}).map(
    ([name, prop]) =>
      `  ${name}: ${prop.type}; ${prop.required ? "required" : "optional"} — ${prop.description}`,
  );
  return [
    `${definition.name} — ${definition.summary}`,
    ...(definition.slot ? [`Slot: ${definition.slot}`] : []),
    ...(definition.model
      ? [`v-model: ${definition.model.type} — ${definition.model.description}`]
      : []),
    ...(props.length ? ["Props:", ...props] : []),
    ...(definition.notes ?? []),
    ...(definition.answer
      ? [
          "Answer form: when placed as the final block, the composer renders it instead of the text input and keeps a read-only snapshot in the user message.",
        ]
      : []),
    "Example:",
    definition.example,
  ];
}

export const WIDGET_SYNTAX = [
  "Use only registered components below. Start each block on a new line directly in markdown (no ```vue fence) with a closed or self-closed root tag. Plain HTML and SVG are allowed inside.",
  'Bind numbers, arrays, and objects with `:` (`:delta="3.6"` without `%`, `:items="[...]"`). Pass strings as plain attributes (`value="3.6%"`). Boolean flags need no value; omit optional props.',
  "Markdown inside widgets does not work: `**`, backticks, `-` lists, `###`, and MD tables render as raw text. Use valid HTML (`<strong>`, `<em>`, `<code>`, `<p>`, `<ul><li>`, `<h3>`, `<table>`).",
  'For reactive calculations, add `<script>` (function body returning `{ ... }`; provides `ref`, `reactive`, `computed`, `watch`, `onMounted`, `reply(data, "label")`). One `<script>` between blocks is shared across all blocks; a `<script>` inside a block is local.',
  "Use verified facts only; never invent numbers.",
];

function compactProps(props: WidgetDefinition["props"]): string {
  if (!props) return "";
  const entries = Object.entries(props).map(
    ([name, prop]) => `${name}${prop.required ? "" : "?"}: ${prop.type}`,
  );
  return entries.length ? `Props: ${entries.join(", ")}` : "";
}

/** Compact entry for the permanent guide; full props and notes stay in `describe()`. */
export function guideDefinition(definition: WidgetDefinition): string[] {
  if (definition.guide) {
    return [
      `${definition.name} — ${definition.summary}`,
      ...definition.guide.split("\n"),
      definition.example,
    ];
  }
  const props = compactProps(definition.props);
  return [
    `${definition.name} — ${definition.summary}`,
    ...(props ? [props] : []),
    ...(definition.notes ?? []),
    definition.example,
  ];
}

export function groupSections(definitions: readonly WidgetDefinition[]): string[] {
  return (Object.keys(GROUPS) as WidgetDefinition["group"][])
    .map((group) => {
      const lines = definitions
        .filter(
          (definition) => definition.group === group && !definition.special && !definition.hidden,
        )
        .flatMap((definition) => [...guideDefinition(definition), ""]);
      return lines.length ? `${GROUPS[group]}:\n${lines.join("\n")}` : "";
    })
    .filter(Boolean);
}

export function specialSection(
  definitions: readonly WidgetDefinition[],
  title = "Special widgets",
  command = "ide.chat.widgets.describe",
): string {
  const special = definitions.filter((definition) => definition.special && !definition.hidden);
  return special.length
    ? [
        `${title} (call ${command} via execute_command before use; skip if IDE commands are unavailable):`,
        ...special.map((definition) => `${definition.name} — ${definition.summary}`),
      ].join("\n")
    : "";
}

/** The guide of extra definitions alone, for a project's widgets appended to the built-in one. */
export function renderWidgetGuide(
  definitions: readonly WidgetDefinition[],
  specialTitle = "Special project widgets",
): string {
  return [
    ...groupSections(definitions),
    specialSection(definitions, specialTitle, "ide.project.widgets.list"),
  ]
    .filter(Boolean)
    .join("\n");
}
