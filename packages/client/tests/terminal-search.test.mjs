import { describe, expect, it } from "vite-plus/test";
import { searchTerminalLines } from "../modules/terminal/lib/search.ts";

describe("searchTerminalLines", () => {
  const lines = [
    "Starting server on port 4177",
    "ERROR: failed to connect to database",
    "Retrying error handler (Error #2)",
    "",
  ];

  it("finds case-insensitive matches with 1-based line and 0-based column", () => {
    const found = searchTerminalLines(lines, "error");
    expect(found).toEqual([
      {
        row: 1,
        line: 2,
        column: 0,
        length: 5,
        text: "ERROR: failed to connect to database",
      },
      {
        row: 2,
        line: 3,
        column: 9,
        length: 5,
        text: "Retrying error handler (Error #2)",
      },
      {
        row: 2,
        line: 3,
        column: 24,
        length: 5,
        text: "Retrying error handler (Error #2)",
      },
    ]);
  });

  it("supports case-sensitive search and result limits", () => {
    expect(searchTerminalLines(lines, "Error", { caseSensitive: true })).toHaveLength(1);
    expect(searchTerminalLines(lines, "error", { limit: 2 })).toHaveLength(2);
    expect(searchTerminalLines(lines, "")).toEqual([]);
  });
});
