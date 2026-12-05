import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { copy, root } from "../../../scripts/distribution/emit.mjs";

const pkg = join(root, "packages/workflow-api");
const tsc = join(root, "node_modules/.bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

for (const path of ["dist", "LICENSE"]) {
  await rm(join(pkg, path), { recursive: true, force: true });
}

execFileSync(
  tsc,
  [
    "--ignoreConfig",
    "--target",
    "es2022",
    "--module",
    "nodenext",
    "--moduleResolution",
    "nodenext",
    "--lib",
    "es2022,dom",
    "--rewriteRelativeImportExtensions",
    "--declaration",
    "--strict",
    "--skipLibCheck",
    "--rootDir",
    join(pkg, "modules/api"),
    "--outDir",
    join(pkg, "dist"),
    join(pkg, "modules/api/index.ts"),
  ],
  { cwd: pkg, stdio: "inherit", shell: process.platform === "win32" },
);

await copy("LICENSE", join(pkg, "LICENSE"));
console.log("@ai-projector/workflow-api собран в packages/workflow-api");
