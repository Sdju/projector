import { expect, test } from "vite-plus/test";
import { parseCsv, serializeCsv } from "../modules/workspace/modules/viewers/lib/csv.ts";
import { isCsv } from "../modules/workspace/open-file.ts";

test("CSV parser handles quotes, delimiters, escaped quotes and multiline cells", () => {
  const source = 'name,note\r\n"Smith, John","said ""hello"""\r\n"two\nlines",x\r\n';
  expect(parseCsv(source)).toEqual([
    ["name", "note"],
    ["Smith, John", 'said "hello"'],
    ["two\nlines", "x"],
  ]);
  expect(serializeCsv(parseCsv(source), source)).toBe(source);
});

test("CSV serialization quotes edited cells and preserves CRLF", () => {
  const source = "a,b\r\nc,d";
  const rows = parseCsv(source);
  rows[1][0] = 'multi,\n"value"';
  expect(serializeCsv(rows, source)).toBe('a,b\r\n"multi,\n""value""",d');
});

test("CSV parser accepts empty files and reports malformed input", () => {
  expect(parseCsv("")).toEqual([]);
  expect(parseCsv("a,b\n1,2")).toEqual([
    ["a", "b"],
    ["1", "2"],
  ]);
  expect(() => parseCsv('a,"unfinished')).toThrow("Не закрыта кавычка");
  expect(() => parseCsv('a,"quoted"x')).toThrow("Неожиданный символ");
});

test("CSV round-trips UTF-8 BOM, empty files, and trailing empty single-column rows", () => {
  const bomSource = '\uFEFF"name",note\r\nAlice,ok\r\n';
  expect(parseCsv(bomSource)).toEqual([
    ["name", "note"],
    ["Alice", "ok"],
  ]);
  expect(serializeCsv(parseCsv(bomSource), bomSource)).toBe("\uFEFFname,note\r\nAlice,ok\r\n");

  const oneColumn = serializeCsv([["a"], ["1"], [""]], "a\n1");
  expect(parseCsv(oneColumn)).toEqual([["a"], ["1"], [""]]);

  const fromEmpty = serializeCsv([[""]], "");
  expect(parseCsv(fromEmpty)).toEqual([[""]]);
});

test("CSV files use a table only outside comparisons", () => {
  const file = { path: "data.CSV", key: "data.CSV:file", content: "a,b" };
  expect(isCsv(file)).toBe(true);
  expect(isCsv({ ...file, scope: { kind: "compare", from: "a", to: "b" } })).toBe(false);
  expect(isCsv({ ...file, original: "a,b" })).toBe(false);
  expect(isCsv({ ...file, path: "data.tsv" })).toBe(false);
});
