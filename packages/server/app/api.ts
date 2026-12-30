import { handleHubRelay } from "../modules/hub/index.ts";
import { isHubRequest, isLocalRequest, withRequestOrigin } from "../modules/access/index.ts";
import { registerBuiltinProviders } from "./providers.ts";
import { routes as hubRoutes } from "../routes/api/hub.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../modules/http/index.ts";
import { createRouteDispatcher, json, methodNotAllowed } from "../modules/transport/index.ts";
import { handlePluginRoute } from "../modules/plugin-routes/index.ts";
import { localOrigin } from "../middlewares/local-origin.ts";
import { routes as integrationsActionsRoutes } from "../routes/api/integrations/[...action].ts";
import { routes as directoriesRoutes } from "../routes/api/directories.ts";
import { routes as healthRoutes } from "../routes/api/health.ts";
import { routes as appOpenRoutes } from "../routes/api/app/open.ts";
import { routes as appHideRoutes } from "../routes/api/app/hide.ts";
import { routes as appRestartRoutes } from "../routes/api/app/restart.ts";
import { routes as appModeRoutes } from "../routes/api/app/mode.ts";
import { routes as appQuitRoutes } from "../routes/api/app/quit.ts";
import { routes as appNetworkRoutes } from "../routes/api/app/network.ts";
import { routes as appUpdateRoutes } from "../routes/api/app/update.ts";
import { routes as onboardingRoutes } from "../routes/api/onboarding.ts";
import { routes as launcherSettingsRoutes } from "../routes/api/launcher/settings.ts";
import { routes as launcherSearchRoutes } from "../routes/api/launcher/search.ts";
import { routes as launcherLaunchRoutes } from "../routes/api/launcher/launch.ts";
import { routes as launcherIconRoutes } from "../routes/api/launcher/icon.ts";
import { routes as eventsRoutes } from "../routes/api/events.ts";
import { routes as statusRoutes } from "../routes/api/status.ts";
import { routes as providersRoutes } from "../routes/api/providers.ts";
import { routes as providersChatgptRoutes } from "../routes/api/providers/chatgpt.ts";
import { routes as providersActiveRoutes } from "../routes/api/providers/active.ts";
import { routes as providersBalanceRoutes } from "../routes/api/providers/balance.ts";
import { routes as providersModelsRoutes } from "../routes/api/providers/models.ts";
import { routes as providersUsageRoutes } from "../routes/api/providers/usage.ts";
import { routes as agentRoutes } from "../routes/api/agent.ts";
import { routes as agentRunsRoutes } from "../routes/api/agent-runs.ts";
import { routes as agentLaunchRoutes } from "../routes/api/agent-launch.ts";
import { routes as agentUsageRoutes } from "../routes/api/agent-usage.ts";
import { routes as agentFormRepairRoutes } from "../routes/api/agent-form-repair.ts";
import { routes as agentAnswerRepairRoutes } from "../routes/api/agent-answer-repair.ts";
import { routes as agentSecretShowRoutes } from "../routes/api/agent-secret-show.ts";
import { routes as agentLensRoutes } from "../routes/api/agent-lens.ts";
import { routes as agentSideRoutes } from "../routes/api/agent-side.ts";
import { routes as agentSkillsRoutes } from "../routes/api/agent-skills.ts";
import { routes as agentFeaturesRoutes } from "../routes/api/agent-features.ts";
import { routes as agentPresetsRoutes } from "../routes/api/agent-presets.ts";
import { routes as agentJudgeRoutes } from "../routes/api/agent-judge.ts";
import { routes as agentRolesRoutes } from "../routes/api/agent-roles.ts";
import { routes as agentBotsRoutes } from "../routes/api/agent-bots.ts";
import { routes as agentBotWorkRoutes } from "../routes/api/agent-bot-work.ts";
import { routes as agentBotGroupsRoutes } from "../routes/api/agent-bot-groups.ts";
import { routes as agentRoutersRoutes } from "../routes/api/agent-routers.ts";
import { routes as agentListenerRoutes } from "../routes/api/agent-listener.ts";
import { routes as agentProjectRolesRoutes } from "../routes/api/agent-project-roles.ts";
import { routes as agentProjectWidgetsRoutes } from "../routes/api/agent-project-widgets.ts";
import { routes as agentWebRoutes } from "../routes/api/agent-web.ts";
import { routes as agentMcpRoutes } from "../routes/api/agent-mcp.ts";
import { routes as agentHooksRoutes } from "../routes/api/agent-hooks.ts";
import { routes as agentMemoryRoutes } from "../routes/api/agent-memory.ts";
import { routes as agentJobsRoutes } from "../routes/api/agent-jobs.ts";
import { routes as agentChatsRoutes } from "../routes/api/agent-chats.ts";
import { routes as agentWorktreesRoutes } from "../routes/api/agent-worktrees.ts";
import { routes as inspectRoutes } from "../routes/api/inspect.ts";
import { routes as pickFolderRoutes } from "../routes/api/pick-folder.ts";
import { routes as previewIconRoutes } from "../routes/api/preview-icon.ts";
import { routes as projectsIndexRoutes } from "../routes/api/projects/index.ts";
import { routes as projectWorkspaceRoutes } from "../routes/api/projects/[id]/workspace.ts";
import { routes as projectReviewRoutes } from "../routes/api/projects/[id]/review.ts";
import { routes as projectWorkspaceReadRoutes } from "../routes/api/projects/[id]/workspace-read.ts";
import { routes as projectSiteRoutes } from "../routes/api/projects/[id]/site.ts";
import { routes as projectTerminalsRoutes } from "../routes/api/projects/[id]/terminals.ts";
import { routes as projectActionsRoutes } from "../routes/api/projects/[id]/index.ts";
import { routes as projectAppearanceRoutes } from "../routes/api/projects/[id]/appearance.ts";
import { routes as canvasRoutes } from "../routes/api/projects/[id]/canvases.ts";
import { routes as ideKeybindingsRoutes } from "../routes/api/ide/keybindings.ts";
import { routes as ideCommandsRoutes } from "../routes/api/ide/commands.ts";
import { routes as editorSettingsRoutes } from "../routes/api/ide/editor.ts";
import { routes as appearanceRoutes } from "../routes/api/appearance.ts";
import { routes as hiddenActionsRoutes } from "../routes/api/ide/hidden-actions.ts";
import { routes as trustNoticesRoutes } from "../routes/api/trust-notices.ts";
import { routes as pluginsRoutes } from "../routes/api/plugins.ts";
import { routes as filesExcludeRoutes } from "../routes/api/ide/files-exclude.ts";
import { routes as dockerRoutes } from "../routes/api/docker.ts";
import { routes as antigravityRoutes } from "../routes/api/antigravity.ts";
import { routes as openCodeRoutes } from "../routes/api/opencode.ts";
import { routes as analyticsRoutes } from "../routes/api/analytics.ts";
import { routes as mediaRoutes } from "../routes/api/media.ts";
import "./media-adapters.ts";
import "./decision-adapters.ts";
import { routes as openAiRoutes } from "../routes/api/openai.ts";
import { routes as browserRoutes } from "../routes/api/browser.ts";
import { routes as workflowsRoutes } from "../routes/api/workflows.ts";
import { ensureAgentsReady } from "./agents.ts";
const dispatch = createRouteDispatcher([
  ...hubRoutes,
  ...openAiRoutes,
  ...mediaRoutes,
  ...browserRoutes,
  ...workflowsRoutes,
  ...analyticsRoutes,
  ...antigravityRoutes,
  ...openCodeRoutes,
  ...dockerRoutes,
  ...filesExcludeRoutes,
  ...editorSettingsRoutes,
  ...appearanceRoutes,
  ...hiddenActionsRoutes,
  ...pluginsRoutes,
  ...trustNoticesRoutes,
  ...ideKeybindingsRoutes,
  ...ideCommandsRoutes,
  ...integrationsActionsRoutes,
  ...directoriesRoutes,
  ...healthRoutes,
  ...appOpenRoutes,
  ...appHideRoutes,
  ...appRestartRoutes,
  ...appQuitRoutes,
  ...appModeRoutes,
  ...appNetworkRoutes,
  ...appUpdateRoutes,
  ...onboardingRoutes,
  ...launcherSettingsRoutes,
  ...launcherSearchRoutes,
  ...launcherLaunchRoutes,
  ...launcherIconRoutes,
  ...eventsRoutes,
  ...statusRoutes,
  ...providersRoutes,
  ...providersChatgptRoutes,
  ...providersActiveRoutes,
  ...providersBalanceRoutes,
  ...providersModelsRoutes,
  ...providersUsageRoutes,
  ...agentMemoryRoutes,
  ...agentMcpRoutes,
  ...agentHooksRoutes,
  ...agentWebRoutes,
  ...agentSkillsRoutes,
  ...agentFeaturesRoutes,
  ...agentPresetsRoutes,
  ...agentJudgeRoutes,
  ...agentRolesRoutes,
  ...agentBotsRoutes,
  ...agentBotWorkRoutes,
  ...agentBotGroupsRoutes,
  ...agentRoutersRoutes,
  ...agentListenerRoutes,
  ...agentProjectRolesRoutes,
  ...agentProjectWidgetsRoutes,
  ...agentRoutes,
  ...agentRunsRoutes,
  ...agentLaunchRoutes,
  ...agentUsageRoutes,
  ...agentFormRepairRoutes,
  ...agentAnswerRepairRoutes,
  ...agentSecretShowRoutes,
  ...agentLensRoutes,
  ...agentSideRoutes,
  ...agentJobsRoutes,
  ...agentChatsRoutes,
  ...agentWorktreesRoutes,
  ...inspectRoutes,
  ...pickFolderRoutes,
  ...previewIconRoutes,
  ...projectsIndexRoutes,
  ...projectSiteRoutes,
  ...projectWorkspaceRoutes,
  ...projectReviewRoutes,
  ...projectWorkspaceReadRoutes,
  ...projectTerminalsRoutes,
  ...projectAppearanceRoutes,
  ...canvasRoutes,
  ...projectActionsRoutes,
]);
export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  registerBuiltinProviders();
  // Plugin agents are discovered asynchronously; the first request sees the whole catalog.
  await ensureAgentsReady();
  let url: URL;
  try {
    // Routing does not depend on the untrusted Host header.
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    json(res, 400, { error: "Некорректный адрес запроса" });
    return true;
  }
  if (!url.pathname.startsWith("/api")) return false;
  const method = req.method ?? "GET";
  const context = { req, res, url, path: url.pathname, method };
  try {
    if (!localOrigin(context)) return true;
    if (handleHubRelay(req, res, url.pathname)) return true;
    const handled = await withRequestOrigin(
      isHubRequest(req) ? "hub" : isLocalRequest(req) ? "local" : "lan",
      async () => (await dispatch(context)) || (await handlePluginRoute(context)),
    );
    if (handled) return true;
    const allow = dispatch.allowed(url.pathname);
    if (allow) methodNotAllowed(res, allow);
    else json(res, 404, { error: "Не найден" });
  } catch (error) {
    json(res, error instanceof HttpError ? error.status : 400, {
      error: error instanceof Error ? error.message : "Ошибка",
    });
  }
  return true;
}
