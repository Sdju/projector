import { NUMERIC_FIELD_TYPES, OPTION_FIELD_TYPES, type PresetFormModel } from "./form-markup.ts";

function encodeAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function quoteSingle(text: string): string {
  return `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** Serializes a visual form model into clean, readable multi-line Vue markup. */
export function serializePresetForm(model: PresetFormModel): string {
  if (!model.fields.length) return "";
  const rootAttrs: string[] = [];
  if (model.summary.trim()) rootAttrs.push(`summary="${encodeAttr(model.summary.trim())}"`);
  if (model.tag === "IntelligentForm" && model.submit.trim()) {
    rootAttrs.push(`submit="${encodeAttr(model.submit.trim())}"`);
  }
  const openTag = rootAttrs.length ? `<${model.tag} ${rootAttrs.join(" ")}>` : `<${model.tag}>`;

  const lines = model.fields.map((field) => {
    const attrs: string[] = [];
    if (field.type !== "text") attrs.push(`type="${field.type}"`);
    if (field.name.trim()) attrs.push(`name="${encodeAttr(field.name.trim())}"`);
    if (field.label.trim()) attrs.push(`label="${encodeAttr(field.label.trim())}"`);
    if (OPTION_FIELD_TYPES.has(field.type) && field.options.length) {
      const cleanOptions = field.options.map((item) => item.trim()).filter(Boolean);
      if (cleanOptions.length) {
        attrs.push(`:options="[${cleanOptions.map(quoteSingle).join(", ")}]"`);
      }
    }
    if (field.initial !== undefined && field.initial !== "") {
      if (Array.isArray(field.initial)) {
        if (field.initial.length) {
          attrs.push(`:initial="[${field.initial.map(quoteSingle).join(", ")}]"`);
        }
      } else if (typeof field.initial === "boolean" || typeof field.initial === "number") {
        attrs.push(`:initial="${field.initial}"`);
      } else if (typeof field.initial === "string") {
        attrs.push(`:initial="${encodeAttr(quoteSingle(field.initial))}"`);
      }
    }
    if (field.type === "textarea" && field.rows && field.rows > 0) {
      attrs.push(`:rows="${field.rows}"`);
    }
    if (NUMERIC_FIELD_TYPES.has(field.type)) {
      if (field.min !== undefined) attrs.push(`:min="${field.min}"`);
      if (field.max !== undefined) attrs.push(`:max="${field.max}"`);
      if (field.step !== undefined) attrs.push(`:step="${field.step}"`);
      if (field.unit.trim()) attrs.push(`unit="${encodeAttr(field.unit.trim())}"`);
    }
    if (field.placeholder.trim()) {
      attrs.push(`placeholder="${encodeAttr(field.placeholder.trim())}"`);
    }
    if (field.hint.trim()) attrs.push(`hint="${encodeAttr(field.hint.trim())}"`);
    if (field.required) attrs.push("required");
    return `  <Field ${attrs.join(" ")} />`;
  });

  if (model.tag === "Form") {
    const btnSummary = model.summary.trim() ? ` summary="${encodeAttr(model.summary.trim())}"` : "";
    lines.push(
      `  <Button submit${btnSummary}>${encodeAttr(model.submit.trim() || "Отправить")}</Button>`,
    );
  }

  return `${openTag}\n${lines.join("\n")}\n</${model.tag}>`;
}
