import { backendLayers, cliLayers, libraryLayers } from "@o-feod/oxlint-structure-plugin/presets";

const adapters = [
  {
    name: "linux-adapter",
    literals: ["^/proc(/|$)", "^(xdotool|xprop|wmctrl)$", "^org\\.kde\\."],
    allowedIn: ["packages/core/modules/os/modules/linux/**"],
    message: "Linux-specific operations must live in the os Linux adapter",
  },
  {
    name: "windows-adapter",
    literals: ["powershell\\.exe|taskkill|ntdll|advapi32|LOCALAPPDATA|WScript\\.Shell|CredRead"],
    allowedIn: ["packages/core/modules/os/modules/windows/**"],
    message: "Windows-specific operations must live in the os Windows adapter",
  },
  {
    name: "darwin-adapter",
    literals: ["^/usr/bin/security$|^osascript$|Library/Application Support"],
    allowedIn: ["packages/core/modules/os/modules/darwin/**"],
    message: "macOS-specific operations must live in the os darwin adapter",
  },
  {
    name: "os-process-launch",
    imports: ["node:child_process"],
    allowedIn: ["packages/core/modules/os/**", "packages/core/modules/os-posix/**"],
    message:
      "Launch processes through os.tools (execFile, exec, execFileSync, spawnProcess): the OS adapter applies platform rules such as hidden Windows consoles and .cmd shims",
  },
  {
    name: "provider-kind-domains",
    literals: [
      "maas\\.qwencloudapi\\.com",
      "dashscope",
      "api\\.deepseek\\.com",
      "opencode\\.ai/inference/go",
      "chatgpt\\.com/settings/usage",
    ],
    allowedIn: [
      "packages/core/modules/providers/qwencloud/**",
      "packages/core/modules/providers/opencode-go/**",
      "packages/core/modules/providers/chatgpt/**",
      "packages/core/modules/providers/deepseek/**",
      "packages/server/modules/provider-kinds/**",
      "packages/client/modules/provider-kinds/**",
    ],
    message: "Provider-specific domains and URLs belong to their provider-kinds adapter",
  },
];

const realtimeTransport = [
  {
    name: "realtime-events-transport",
    literals: ["^/api/events($|\\?)"],
    allowedIn: ["packages/client/modules/realtime/**"],
    message:
      "Direct /api/events connections are forbidden outside packages/client/modules/realtime; listen to projector:* events instead",
  },
];

/** Node-only infrastructure stays out of browser/domain roots except these modules. */
const nodeOnly = [
  {
    name: "node-platform",
    imports: ["node:**", "node-gtk", "dbus-next", "node-pty", "ws"],
    allowedIn: [
      "packages/core/modules/app-paths/**",
      "packages/core/modules/os/**",
      "packages/core/modules/os-posix/**",
      "packages/core/modules/node-http/**",
    ],
    message: "Platform dependency in browser/domain code",
  },
  {
    name: "node-infrastructure-modules",
    imports: [
      "@ai-projector/core/modules/node-http/**",
      "@ai-projector/core/modules/os",
      "@ai-projector/core/modules/os/**",
      "@ai-projector/core/modules/app-paths",
      "@ai-projector/core/modules/app-paths/**",
    ],
    allowedIn: [
      "packages/core/modules/app-paths/**",
      "packages/core/modules/os/**",
      "packages/core/modules/os-posix/**",
    ],
    message: "Browser/domain code cannot consume Node OS infrastructure",
  },
];

/** FEOD architecture policy for every Projector root. Docs: docs/architecture.md */
/** @type {import("@o-feod/oxlint-structure-plugin").FeodConfig} */
export default {
  rootDefault: {
    // Only the configured roots are architecture; tooling, tests and docs are not.
    ignore: [
      "**/node_modules/**",
      "**/package.json",
      "**/README.md",
      "**/LICENSE",
      "**/scripts/**",
      "tests/**",
      "packages/*/tests/**",
      "evals/**",
      "scripts/**",
      "bin/**",
      "docs/**",
      "public/**",
      "resources/**",
      "dist/**",
      // Generated trees of the published packages.
      "packages/ide/**",
      "packages/native/dist/**",
      "packages/hub/packages/**",
      "packages/hub/dist/**",
      "packages/plugin-api/dist/**",
      "packages/workflow-api/dist/**",
      "**/*.config.*",
      "feod.config.mjs",
    ],
    layerDirs: { global: "globals" },
    layerAliases: {
      "@ai-projector/client": "packages/client",
      "@ai-projector/server": "packages/server",
      "@ai-projector/native": "packages/native",
      "@ai-projector/core": "packages/core",
      "@ai-projector/cli": "packages/cli",
      "@ai-projector/hub": "packages/hub",
      "@ai-projector/plugin-api": "packages/plugin-api/modules/api",
      "@ai-projector/workflow-api": "packages/workflow-api/modules/api",
    },
    imports: { computed: "forbid", unresolved: "forbid" },
    cycles: { modules: true, types: "include" },
    submodules: {
      visibility: "parent-only",
      parentImports: "public",
      childImportsParent: "implementation",
    },
    globals: { allowedFiles: ["**/*.d.ts"], localImports: "forbid" },
    modules: {
      publicEntries: ["index.ts"],
      requirePublicEntry: true,
      forbiddenNames: ["common", "shared", "utils"],
    },
    inventory: { uncovered: true },
    extra: {
      largeFiles: {
        thresholds: { default: 400, ".vue": 500 },
        files: {},
      },
      confine: adapters,
    },
  },
  roots: {
    "packages/client": {
      dependencies: ["packages/core", "packages/plugin-api"],
      transitModules: ["agents-integration", "agent-widgets", "provider-kinds"],
      extra: { confine: [...nodeOnly, ...adapters, ...realtimeTransport] },
    },
    "packages/hub": { layers: backendLayers, dependencies: ["packages/core"] },
    "packages/server": {
      layers: backendLayers,
      dependencies: ["packages/core", "packages/workflow-api"],
      transitModules: ["agents-integration", "agents", "provider-kinds"],
    },
    "packages/native": { dependencies: ["packages/core"] },
    "packages/core": {
      layers: libraryLayers,
      dependencies: ["packages/workflow-api"],
      transitModules: ["agents-integration", "agent-widgets", "providers"],
      extra: { confine: [...nodeOnly, ...adapters] },
    },
    "packages/cli": { layers: cliLayers, dependencies: ["packages/core"] },
    "packages/plugin-api": { dependencies: [] },
    "packages/workflow-api": { dependencies: [] },
  },
};
