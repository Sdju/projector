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

/** Host-specific Git integration code stays in its own adapter modules. */
const gitHostBoundaries = [
  {
    name: "git-host-modules",
    targets: [
      "packages/core/modules/github/**",
      "packages/core/modules/gitlab/**",
      "packages/server/modules/github/**",
      "packages/server/modules/gitlab/**",
      "packages/client/modules/github/**",
      "packages/client/modules/gitlab/**",
      "packages/client/modules/github-workspace/**",
      "packages/client/modules/gitlab-workspace/**",
    ],
    allowedIn: [
      "packages/core/modules/github/**",
      "packages/core/modules/gitlab/**",
      "packages/core/modules/project/**",
      "packages/core/modules/launcher/**",
      "packages/server/modules/github/**",
      "packages/server/modules/gitlab/**",
      "packages/server/modules/git-host-kinds/**",
      "packages/server/modules/git-hosts/**",
      "packages/server/app/**",
      "packages/client/modules/github/**",
      "packages/client/modules/gitlab/**",
      "packages/client/modules/git-host-kinds/**",
      "packages/client/modules/git-hosts/**",
      "packages/client/modules/github-workspace/**",
      "packages/client/modules/gitlab-workspace/**",
      "packages/client/modules/project/index.ts",
      "packages/client/modules/project/project-route.ts",
      "packages/client/modules/app-settings/sections.ts",
      "packages/client/pages/projects/[...projectPath].vue",
      "packages/client/app/**",
      "packages/client/pages/gh/**",
      "packages/client/pages/gl/**",
      "packages/native/app/**",
      "packages/native/modules/**",
    ],
    message: "Git-host code belongs to its adapter; generic modules use the git-hosts registry",
  },
  {
    name: "git-host-literals",
    literals: ["\\bgithub\\.com\\b", "\\bgitlab\\.com\\b", "\\bapi\\.github\\.com\\b"],
    allowedIn: [
      "packages/core/modules/github/**",
      "packages/core/modules/gitlab/**",
      "packages/core/modules/project/ref.ts",
      "packages/core/modules/launcher/query.ts",
      "packages/core/modules/app-update/**",
      "packages/server/modules/github/**",
      "packages/server/modules/gitlab/**",
      "packages/server/modules/git-host-kinds/**",
      "packages/server/modules/plugins/**",
      "packages/client/modules/github/**",
      "packages/client/modules/gitlab/**",
      "packages/client/modules/git-host-kinds/**",
      "packages/client/modules/gitlab-workspace/**",
      "packages/client/modules/project/project-route.ts",
      "packages/client/app/layouts/AppShell.vue",
    ],
    message: "Git-host domains belong to their adapter; common code must not name a specific host",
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
        files: {
          "packages/client/modules/provider/ui/ProviderModelRow.vue": {
            ceiling: 705,
            plan: "Разделить строку модели и редактор её параметров на дочерние Vue-компоненты",
          },
          "packages/client/modules/plugins/PluginCatalog.vue": {
            ceiling: 583,
            plan: "Вынести карточку плагина и список результатов в дочерние Vue-компоненты",
          },
          "packages/client/modules/agent/ui/AgentChat.vue": {
            ceiling: 551,
            plan: "Вынести оставшиеся панели и обработчики чата в дочерние Vue-компоненты и модельные модули",
          },
        },
      },
      confine: adapters,
    },
  },
  roots: {
    "packages/client": {
      dependencies: ["packages/core", "packages/plugin-api"],
      transitModules: ["agents-integration", "agent-widgets", "provider-kinds", "git-host-kinds"],
      extra: { confine: [...nodeOnly, ...adapters, ...realtimeTransport, ...gitHostBoundaries] },
    },
    "packages/hub": { layers: backendLayers, dependencies: ["packages/core"] },
    "packages/server": {
      layers: backendLayers,
      dependencies: ["packages/core", "packages/workflow-api"],
      transitModules: [
        "agents-integration",
        "agents",
        "provider-kinds",
        "git-host-kinds",
        "media-adapters",
        "decision-adapters",
      ],
      extra: { confine: [...gitHostBoundaries] },
    },
    "packages/native": {
      dependencies: ["packages/core"],
      extra: { confine: [...adapters, ...gitHostBoundaries] },
    },
    "packages/core": {
      layers: libraryLayers,
      dependencies: ["packages/workflow-api"],
      transitModules: ["agents-integration", "agent-widgets", "providers"],
      extra: { confine: [...nodeOnly, ...adapters, ...gitHostBoundaries] },
    },
    "packages/cli": { layers: cliLayers, dependencies: ["packages/core"] },
    "packages/plugin-api": { dependencies: [] },
    "packages/workflow-api": { dependencies: [] },
  },
};
