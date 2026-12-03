import { expect, test } from "vite-plus/test";
import {
  downloadDragName,
  isFileDrag,
  isProjectorDrag,
  projectorDragType,
  readProjectorDrag,
  sanitizeDragFilename,
  setDownloadDrag,
  setProjectorDrag,
} from "../modules/path-drop/index.ts";
import { droppedTerminalPaths } from "../modules/terminal/lib/drop.ts";
import { workspaceDownloadUrl } from "../modules/workspace-api/index.ts";

function transfer(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get types() {
      return [...values.keys()];
    },
    getData: (type) => values.get(type) ?? "",
    setData(type, value) {
      values.set(type, String(value));
    },
  };
}

test("reads a plain file entry and keeps one selected path", () => {
  const data = transfer();
  setProjectorDrag(data, { projectId: "p", path: "src/a.ts", paths: ["src/a.ts"] });
  expect(isProjectorDrag(data)).toBe(true);
  expect(readProjectorDrag(data)).toStrictEqual({
    projectId: "p",
    path: "src/a.ts",
    paths: ["src/a.ts"],
  });
});

test("keeps a commit and its staged side, and drops broken selections", () => {
  const data = transfer({
    [projectorDragType]: JSON.stringify({
      projectId: "p",
      path: "src/a.ts",
      paths: ["src/a.ts", "", 42],
      commit: "abc123",
      staged: true,
    }),
  });
  expect(readProjectorDrag(data)).toStrictEqual({
    projectId: "p",
    path: "src/a.ts",
    paths: ["src/a.ts"],
    commit: "abc123",
    staged: true,
  });
});

test("ignores foreign and damaged data", () => {
  expect(isProjectorDrag(null)).toBe(false);
  expect(readProjectorDrag(transfer())).toBeUndefined();
  expect(readProjectorDrag(transfer({ [projectorDragType]: "not json" }))).toBeUndefined();
  expect(
    readProjectorDrag(transfer({ [projectorDragType]: JSON.stringify({ path: "a" }) })),
  ).toBeUndefined();
  expect(
    readProjectorDrag(transfer({ [projectorDragType]: JSON.stringify({ projectId: "p" }) })),
  ).toBeUndefined();
});

test("the terminal takes the path of a commit file and ignores its hash", async () => {
  const data = transfer();
  setProjectorDrag(data, {
    projectId: "p",
    path: "src/a.ts",
    paths: ["src/a.ts"],
    commit: "abc123",
  });
  const paths = await droppedTerminalPaths(
    data,
    () => {
      throw new Error("Unexpected upload");
    },
    async (projectId, path) => {
      expect(projectId).toBe("p");
      expect(path).toBe("src/a.ts");
      return `/project/${path}`;
    },
  );
  expect(paths).toStrictEqual(["/project/src/a.ts"]);
});

test("DownloadURL formats absolute URLs, sanitizes OS-unsafe names and never triggers isFileDrag", () => {
  const data = transfer();
  setProjectorDrag(data, { projectId: "p", path: "docs/отчёт:1.pdf", paths: ["docs/отчёт:1.pdf"] });
  const ok = setDownloadDrag(data, {
    url: "/api/devices/box-1/projects/p/workspace/download?path=docs%2F%D0%BE%D1%82%D1%87%D1%91%D1%82%3A1.pdf",
    filename: downloadDragName(["docs/отчёт:1.pdf"], false),
    baseUrl: "https://hub.example/devices/box-1/p",
  });
  expect(ok).toBe(true);
  expect(data.getData("DownloadURL")).toBe(
    "application/octet-stream:отчёт_1.pdf:https://hub.example/api/devices/box-1/projects/p/workspace/download?path=docs%2F%D0%BE%D1%82%D1%87%D1%91%D1%82%3A1.pdf",
  );
  expect(isFileDrag(data)).toBe(false);
  expect(isProjectorDrag(data)).toBe(true);

  expect(sanitizeDragFilename('bad:name<>*?"|.. ')).toBe("bad_name______");
  expect(downloadDragName(["src/lib"], true)).toBe("lib.zip");
  expect(downloadDragName(["a.ts", "b.ts", "c.ts"], true)).toBe("a.ts-3.zip");

  const rejected = transfer();
  expect(
    setDownloadDrag(rejected, {
      url: "file:///etc/passwd",
      filename: "passwd",
      baseUrl: "http://localhost:4177/",
    }),
  ).toBe(false);
  expect(rejected.getData("DownloadURL")).toBe("");
});

test("workspaceDownloadUrl builds local, commit and Hub device URLs seamlessly", () => {
  const originalLocation = globalThis.location;
  try {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { pathname: "/projects/demo", href: "http://localhost:4177/projects/demo" },
    });
    expect(workspaceDownloadUrl("demo", ["src/a.ts"])).toBe(
      "/api/projects/demo/workspace/download?path=src%2Fa.ts",
    );
    expect(workspaceDownloadUrl("demo", ["a.ts", "b.ts"], { kind: "commit", rev: "abc1234" })).toBe(
      "/api/projects/demo/workspace/download?path=a.ts&path=b.ts&rev=abc1234",
    );

    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: {
        pathname: "/devices/work-pc/projects/demo",
        href: "https://hub.example/devices/work-pc/projects/demo",
      },
    });
    expect(workspaceDownloadUrl("demo", ["src"])).toBe(
      "/api/devices/work-pc/projects/demo/workspace/download?path=src",
    );
  } finally {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: originalLocation,
    });
  }
});
