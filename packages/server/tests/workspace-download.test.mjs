import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { promisify } from "node:util";
import { afterEach, expect, test } from "vite-plus/test";
import { sendProjectDownload } from "../modules/workspace/index.ts";

const exec = promisify(execFile);
const tempDirs = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "projector-download-"));
  tempDirs.push(dir);
  return dir;
}

function captureResponse() {
  const headers = new Map();
  const chunks = [];
  let finished = false;
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
    final(callback) {
      finished = true;
      callback();
    },
  });
  stream.statusCode = 0;
  stream.headersSent = false;
  stream.setHeader = (name, value) => {
    headers.set(name.toLowerCase(), String(value));
  };
  stream.getHeader = (name) => headers.get(name.toLowerCase());
  const originalWrite = stream.write.bind(stream);
  stream.write = (...args) => {
    stream.headersSent = true;
    return originalWrite(...args);
  };
  const originalEnd = stream.end.bind(stream);
  stream.end = (...args) => {
    stream.headersSent = true;
    return originalEnd(...args);
  };
  return {
    res: stream,
    headers,
    get body() {
      return Buffer.concat(chunks);
    },
    get finished() {
      return finished;
    },
  };
}

async function readZipWithPython(zipBuffer) {
  const dir = await makeTempDir();
  const file = join(dir, "out.zip");
  await writeFile(file, zipBuffer);
  const script = `
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    bad = z.testzip()
    if bad is not None:
        raise RuntimeError(f"CRC error in {bad}")
    result = {}
    for info in z.infolist():
        result[info.filename] = None if info.is_dir() else z.read(info.filename).decode("utf-8")
    print(json.dumps(result, ensure_ascii=True))
`;
  const { stdout } = await exec("python3", ["-c", script, file]);
  return JSON.parse(stdout);
}

test("streams a single live file with safe attachment headers and UTF-8 filename", async () => {
  const root = await makeTempDir();
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", "отчёт.txt"), "Привет, мир!\n", "utf8");

  const capture = captureResponse();
  await sendProjectDownload(capture.res, root, ["docs/отчёт.txt"]);

  expect(capture.res.statusCode).toBe(200);
  expect(capture.headers.get("content-type")).toBe("application/octet-stream");
  expect(capture.headers.get("x-content-type-options")).toBe("nosniff");
  expect(capture.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  expect(capture.headers.get("content-disposition")).toContain(
    "filename*=UTF-8''%D0%BE%D1%82%D1%87%D1%91%D1%82.txt",
  );
  expect(capture.headers.get("content-length")).toBe(String(Buffer.byteLength("Привет, мир!\n")));
  expect(capture.body.toString("utf8")).toBe("Привет, мир!\n");
});

test("packs a directory into a valid streaming ZIP while skipping symlinks and excluded paths", async () => {
  const root = await makeTempDir();
  const outside = await makeTempDir();
  await writeFile(join(outside, "secret.txt"), "top-secret");

  await mkdir(join(root, "pkg", "nested"), { recursive: true });
  await mkdir(join(root, "pkg", "empty"), { recursive: true });
  await mkdir(join(root, "pkg", ".git"), { recursive: true });
  await writeFile(join(root, "pkg", "a.txt"), "hello world");
  await writeFile(join(root, "pkg", "nested", "файл.md"), "# Заголовок");
  await writeFile(join(root, "pkg", ".git", "HEAD"), "ref: refs/heads/main");
  await symlink(join(outside, "secret.txt"), join(root, "pkg", "escape.txt"));

  const capture = captureResponse();
  await sendProjectDownload(capture.res, root, ["pkg"]);

  expect(capture.res.statusCode).toBe(200);
  expect(capture.headers.get("content-type")).toBe("application/zip");
  expect(capture.headers.get("content-disposition")).toContain('filename="pkg.zip"');

  const entries = await readZipWithPython(capture.body);
  expect(entries).toStrictEqual({
    "pkg/a.txt": "hello world",
    "pkg/empty/": null,
    "pkg/nested/файл.md": "# Заголовок",
  });
});

test("packs multiple selected paths and preserves relative paths on basename collisions", async () => {
  const root = await makeTempDir();
  await mkdir(join(root, "a"), { recursive: true });
  await mkdir(join(root, "b"), { recursive: true });
  await writeFile(join(root, "a", "index.ts"), "export const a = 1;");
  await writeFile(join(root, "b", "index.ts"), "export const b = 2;");

  const capture = captureResponse();
  await sendProjectDownload(capture.res, root, ["a/index.ts", "b/index.ts"]);

  expect(capture.headers.get("content-type")).toBe("application/zip");
  expect(capture.headers.get("content-disposition")).toContain('filename="index.ts-2.zip"');

  const entries = await readZipWithPython(capture.body);
  expect(entries).toStrictEqual({
    "a/index.ts": "export const a = 1;",
    "b/index.ts": "export const b = 2;",
  });
});

test("streams files and folders from a committed Git snapshot", async () => {
  const root = await makeTempDir();
  await exec("git", ["init", "-q"], { cwd: root });
  await exec("git", ["config", "core.autocrlf", "true"], { cwd: root });
  await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
  await exec("git", ["config", "user.name", "Test"], { cwd: root });
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "app.ts"), "v1\n");
  await exec("git", ["add", "."], { cwd: root });
  await exec("git", ["commit", "-q", "-m", "initial"], { cwd: root });
  const { stdout: rev } = await exec("git", ["rev-parse", "HEAD"], { cwd: root });
  const commit = rev.trim();

  // Overwrite working copy so we prove the download reads from the commit, not disk.
  await writeFile(join(root, "src", "app.ts"), "v2-dirty\n");

  const fileCapture = captureResponse();
  await sendProjectDownload(fileCapture.res, root, ["src/app.ts"], commit);
  expect(fileCapture.headers.get("content-type")).toBe("application/octet-stream");
  expect(fileCapture.body.toString("utf8")).toBe("v1\n");

  const dirCapture = captureResponse();
  await sendProjectDownload(dirCapture.res, root, ["src"], commit);
  expect(dirCapture.headers.get("content-type")).toBe("application/zip");
  const entries = await readZipWithPython(dirCapture.body);
  expect(entries["src/app.ts"]).toBe("v1\n");
});

test("rejects traversal, excluded paths, missing paths and empty selection", async () => {
  const root = await makeTempDir();
  const outside = await makeTempDir();
  await writeFile(join(outside, "secret.txt"), "nope");
  await symlink(join(outside, "secret.txt"), join(root, "link.txt"));

  const dummy = () => new EventEmitter();
  await expect(sendProjectDownload(dummy(), root, [])).rejects.toMatchObject({ status: 400 });
  await expect(sendProjectDownload(dummy(), root, ["../secret.txt"])).rejects.toMatchObject({
    status: 403,
  });
  await expect(sendProjectDownload(dummy(), root, [".git/config"])).rejects.toMatchObject({
    status: 403,
  });
  await expect(sendProjectDownload(dummy(), root, ["link.txt"])).rejects.toMatchObject({
    status: 403,
  });
  await expect(sendProjectDownload(dummy(), root, ["missing.txt"])).rejects.toMatchObject({
    status: 404,
  });
});
