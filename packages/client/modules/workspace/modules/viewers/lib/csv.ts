export function parseCsv(content: string): string[][] {
  const source = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;

  const endField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else field += char;
      continue;
    }
    if (afterQuote) {
      if (char === "," || char === "\r" || char === "\n") afterQuote = false;
      else throw new Error(`Неожиданный символ после закрывающей кавычки: позиция ${index + 1}`);
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === ",") endField();
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      endRow();
    } else field += char;
  }
  if (quoted) throw new Error("Не закрыта кавычка в CSV");
  if (field || row.length || (source.length > 0 && !/[\r\n]$/.test(source))) endRow();
  return rows;
}

export function serializeCsv(rows: readonly (readonly string[])[], content = "") {
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const serialized = rows
    .map((row) =>
      row
        .map((value) => {
          const field = value ?? "";
          return /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
        })
        .join(","),
    )
    .join(newline);
  const lastRow = rows[rows.length - 1];
  const endsWithEmptySingleCell = lastRow?.length === 1 && (lastRow[0] ?? "") === "";
  const trailing =
    rows.length > 0 && (/[\r\n]$/.test(content) || endsWithEmptySingleCell) ? newline : "";
  return bom + serialized + trailing;
}
