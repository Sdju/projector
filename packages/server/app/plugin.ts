import { attachHubRelay, bindHub } from "../modules/hub/index.ts";
import { findProject, loadProjects } from "../modules/projects/index.ts";
import { bindWorkspaceEvents } from "../modules/workspace/index.ts";
import type { RuntimeHandlers } from "./runtime-contract.ts";
import type { HttpServer } from "vite-plus";
import { handleApi } from "./api.ts";
import { clearInstance, writeInstance } from "../modules/instance/index.ts";
import {
  appUrl,
  appPort,
  setAppPort,
  startServerLogRotation,
} from "@ai-projector/core/modules/app-paths/index.ts";
import { os, PARENT_SESSION_ENV } from "@ai-projector/core/modules/os/index.ts";
import { openLauncher, startTray } from "../modules/window/index.ts";
import type { ServerMode } from "@ai-projector/core/modules/server-mode/index.ts";
import { attachTerminalServer, listTerminalSessions } from "../modules/terminal/index.ts";
import {
  pruneRuns,
  reconcileStaleRuns,
  recoverJobs,
  bindAgentEventStreams,
  startChatResume,
  startJobContinuation,
  stopJobContinuation,
  stopUnavailableHostedAgents,
} from "../modules/agent/index.ts";
import { ensureAgentsReady, registerBuiltinAgents } from "./agents.ts";
import { parseProjectPluginId } from "@ai-projector/core/modules/plugins/index.ts";
import { discoverProjectPlugins } from "../modules/project-plugins/index.ts";
import { registerBuiltinProviders } from "./providers.ts";
import { registerBuiltinWidgetDefinitions } from "./widgets.ts";
import { registerBuiltinAgentFeatures } from "./features.ts";
import { ensureIdeMcpToken, bindIdeCommandEvents } from "../modules/ide/index.ts";
import { reconcileOnStartup } from "../modules/environments/index.ts";
import { restoreRestartedProjects } from "../modules/restart/index.ts";
import { reconcileStaleWorkflowRuns } from "../modules/workflows/index.ts";
import { scheduleAppUpdateCheck } from "../modules/app-update/index.ts";
import {
  closeRoutineStore,
  startBotRoutines,
  stopBotRoutines,
} from "../modules/agent-routines/index.ts";
import { startUsageWatch, stopUsageWatch } from "../modules/usage-watch/index.ts";
import {
  discoverPlugins,
  pluginsDirectory,
  watchPluginDirectory,
} from "../modules/plugins/index.ts";

import {
  attachSharedTerminalServer,
  attachTerminalControlServer,
  terminalControl,
} from "../modules/terminal-control/index.ts";
import { authorizeHttp, accessAllowed } from "../modules/access/index.ts";
import { readHotState, setHotState } from "../modules/hot-state/index.ts";
import {
  attachBrowserProxy,
  attachBrowserProxyApi,
  handleProxyHost,
  isProxyHost,
} from "../modules/browser/index.ts";

/** Process hooks must survive Vite's config reload without retaining old module closures. */
function bindHooks(): void {
  const previous = readHotState<() => void>("projectorExitHook");
  if (previous) process.off("exit", previous);
  const hook = () => {
    // A silent start that never reaches the UI is otherwise indistinguishable from a crash.
    console.log(`Projector: процесс завершается (код ${process.exitCode ?? 0})`);
    clearInstance();
  };
  setHotState("projectorExitHook", hook);
  process.on("exit", hook);
}

/** Общая часть dev, preview и standalone: режим, сокеты терминалов, запись instance, окно. */
export function bindRuntime(
  httpServer: HttpServer | null,
  mode: ServerMode,
  handlers: () => RuntimeHandlers = getRuntimeHandlers,
): () => void {
  os.clearSessionEnv(PARENT_SESSION_ENV);
  // The daemon owns its log file: keep it bounded while dev warnings write megabytes.
  startServerLogRotation();
  // Регистрация при вызове, а не при импорте: импорт конфига Vite не должен трогать агентов.
  registerBuiltinProviders();
  registerBuiltinAgents();
  registerBuiltinWidgetDefinitions();
  registerBuiltinAgentFeatures();
  void ensureIdeMcpToken().catch((error: unknown) =>
    console.error("Ключ IDE MCP:", error instanceof Error ? error.message : error),
  );
  setHotState("projectorRuntimeMode", mode);
  // Idempotent: after a dev reload the watch resumes from the reads kept on globalThis.
  startUsageWatch();
  const subscriptions = [
    bindAgentEventStreams(),
    bindIdeCommandEvents(),
    bindWorkspaceEvents(),
    watchPluginDirectory(pluginsDirectory, discoverPlugins),
  ];
  const deactivate = () => subscriptions.forEach((off) => off());
  if (!httpServer) return deactivate;
  const allowed: typeof accessAllowed = (...args) => handlers().accessAllowed(...args);
  const operations = {
    allowed,
    control: (...args: Parameters<typeof terminalControl>) => handlers().terminalControl(...args),
    sessions: (...args: Parameters<typeof listTerminalSessions>) =>
      handlers().terminalSessions(...args),
    project: (...args: Parameters<typeof findProject>) => handlers().findProject(...args),
  };
  const transports = [
    attachBrowserProxy(httpServer),
    attachHubRelay(httpServer),
    attachTerminalServer(httpServer, {
      allowed,
      projects: (...args) => handlers().loadProjects(...args),
    }),
    attachTerminalControlServer(httpServer, operations),
    attachSharedTerminalServer(httpServer, operations),
  ];
  const stopHub = bindHub({
    handle(req, res) {
      void handlers()
        .handleHttp(req, res, () => res.writeHead(404).end())
        .catch(() => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
    },
    attach(server) {
      const disposers = [
        attachBrowserProxyApi(server),
        attachTerminalServer(server, {
          allowed,
          projects: (...args) => handlers().loadProjects(...args),
        }),
        attachTerminalControlServer(server, operations),
        attachSharedTerminalServer(server, operations),
      ];
      return () => disposers.forEach((dispose) => dispose?.());
    },
  });
  const listening = () => {
    const address = httpServer.address();
    const port = address && typeof address === "object" ? address.port : appPort();
    setAppPort(port);
    const url = appUrl();
    // Child agents and their MCP servers reach the actual listening address.
    process.env.PROJECTOR_URL = url;
    void writeInstance(port).catch((error) => console.error("Запись экземпляра Projector:", error));
    bindHooks();
    const scopes = new Map<string, Promise<unknown>>();
    const prepareAgent = async (backend: string) => {
      const owner = parseProjectPluginId(backend);
      if (!owner) return;
      const scan = scopes.get(owner.projectId) ?? discoverProjectPlugins(owner.projectId);
      scopes.set(owner.projectId, scan);
      await scan;
    };
    void ensureAgentsReady()
      .then(async () => {
        await stopUnavailableHostedAgents(prepareAgent).catch((error) =>
          console.error(
            "Остановка недоступных агентов:",
            error instanceof Error ? error.message : error,
          ),
        );
        await reconcileStaleWorkflowRuns().catch((error) =>
          console.error(
            "Проверка зависших запусков workflow:",
            error instanceof Error ? error.message : error,
          ),
        );
        await recoverJobs(prepareAgent).catch((error) =>
          console.error("Фоновые агенты:", error instanceof Error ? error.message : error),
        );
        startBotRoutines(prepareAgent);
      })
      .then(async () => {
        await reconcileStaleRuns().catch((error) =>
          console.error("Проверка зависших ходов:", error instanceof Error ? error.message : error),
        );
        startChatResume();
        startJobContinuation(prepareAgent);
        return pruneRuns();
      })
      .catch(() => {});
    const reconciled = reconcileOnStartup().catch((error) =>
      console.error("Очистка контейнеров:", error.message),
    );
    void restoreRestartedProjects({ before: reconciled }).catch((error: unknown) =>
      console.error(
        "Восстановление проектов после перезапуска:",
        error instanceof Error ? error.message : error,
      ),
    );
    scheduleAppUpdateCheck();
    if (process.env.PROJECTOR_WINDOW === "1") {
      void openLauncher(url).catch(console.error);
    } else if (os.supported) {
      // `vp dev` не открывает палитру, но хоткей и иконка должны быть сразу.
      void startTray(url).catch((error: unknown) =>
        console.warn("Трей недоступен:", error instanceof Error ? error.message : error),
      );
    }
  };
  if (httpServer.listening) bindHooks();
  else httpServer.once("listening", listening);
  return () => {
    httpServer.off("listening", listening);
    stopJobContinuation();
    stopBotRoutines();
    closeRoutineStore();
    stopUsageWatch();
    stopHub();
    for (const dispose of transports) dispose?.();
    deactivate();
  };
}

/** A complete request/operation generation; no resource is recreated while constructing it. */
export function getRuntimeHandlers(): RuntimeHandlers {
  return {
    async handleHttp(req, res, next) {
      if (isProxyHost(req)) {
        await handleProxyHost(req, res);
        return;
      }
      if (!authorizeHttp(req, res, true)) return;
      if (!(await handleApi(req, res))) next();
    },
    terminalControl,
    terminalSessions: listTerminalSessions,
    accessAllowed,
    findProject,
    loadProjects,
  };
}
