import { runHostedAgent, type AgentBackend, type AgentRunOptions } from "../../agent/index.ts";
import { fileURLToPath } from "node:url";
import type { ModelMessage } from "ai";
import type { Project } from "../../projects/index.ts";
import { createAgentTools } from "./agent-tools.ts";
import { taskRunnerFor } from "./projector-task.ts";
import {
  budgetNote,
  COMPACT_COMMAND,
  compactChat,
  compactHistory,
  contextOf,
  controls,
  costOf,
  createSideTools,
  createTurnInput,
  SIDE_LIMITS,
  sideAbort,
  sideSystem,
  splitAtCompaction,
  streamProjectorAnswer,
  taskSpendRecorder,
  THINKING,
  toMessages,
  tokensOf,
  TRUST,
  turnBudget,
  quietModelFor,
  recordTurnLimit,
  resolveTurnRoute,
  userMessage,
} from "./modules/context/index.ts";
import {
  connectMcp,
  expandSlash,
  exaApprovalMemory,
  listSkills,
  loadHooks,
  runStopHooks,
  skillsForRole,
  withHooks,
  type McpConnection,
} from "./modules/tools/index.ts";
import { createBashReviewer } from "./modules/doctors/index.ts";
import { projectorSystem } from "./projector-system.ts";
import { featureEnabled } from "../../agent-features/index.ts";
import { AUTOMATIC_COMPACTION } from "@ai-projector/core/modules/agent-compaction/index.ts";
import { getRequestOrigin } from "../../access/index.ts";
import { assertProviderBackgroundAllowed, createChatModel } from "../../providers/index.ts";
import { evaluateAgentGuards } from "../../agent-guards/index.ts";
import { trustedProjectWidgets } from "../../project-widgets/index.ts";

/** The window of a model that has none registered in the provider settings; the context ring is measured against it. */
const DEFAULT_CONTEXT_SIZE = Number(process.env.PROJECTOR_AGENT_CONTEXT_TOKENS) || 128_000;

/** The runner process of a hosted answer (the composition root, which also registers the widgets). */
const RUNNER = fileURLToPath(new URL("../../../app/projector-runner.ts", import.meta.url));

/** The run: held by its own process when the route gave it one, otherwise in this process. */
async function run(options: AgentRunOptions): Promise<void> {
  if (!options.run) return runProjector(options);
  // The runner reads the provider keys itself, so it gets the server's environment; the shell
  // tool drops anything that looks like a secret before it starts a command.
  await runHostedAgent(
    options,
    options.run,
    {
      runner: RUNNER,
      approvalMemory: (request) => exaApprovalMemory(options, request),
      cwd: options.cwd || process.cwd(),
      env: { ...process.env, PROJECTOR_REQUEST_ORIGIN: getRequestOrigin() },
    },
    options.messageId,
  );
}

/** MCP servers live for one turn: whatever the turn started is stopped however it ends. */
export async function runProjector(options: AgentRunOptions): Promise<void> {
  const effective = options.side ? { ...options, abort: sideAbort(options.abort) } : options;
  const open = { close: async () => {} };
  const input = createTurnInput(effective);
  try {
    await turn(effective, open, input);
  } finally {
    input.close();
    await open.close();
  }
}
async function turn(
  options: AgentRunOptions,
  open: { close: () => Promise<void> },
  input: ReturnType<typeof createTurnInput>,
): Promise<void> {
  const side = options.side === true;
  const routePlan = await resolveTurnRoute(options);
  const { routerId, routerName, targets } = routePlan;
  const initialTarget = targets[0]!;
  const sessionId = options.sessionId || options.chat;
  let activeResolved = initialTarget.resolved;
  const automaticCompaction =
    options.message.trim() === COMPACT_COMMAND &&
    options.selection?.[AUTOMATIC_COMPACTION] === "true";
  if (automaticCompaction) await assertProviderBackgroundAllowed(activeResolved);
  let quietModel = quietModelFor(activeResolved, automaticCompaction, sessionId);
  const charge = (task: string) =>
    taskSpendRecorder(task, activeResolved.price, activeResolved.id, activeResolved.modelName);
  const mode = options.selection?.[TRUST] ?? options.permissionMode;
  const added: Project[] = [];
  const review =
    mode === "auto"
      ? (command: string) =>
          createBashReviewer(quietModel, options.cwd, options.abort, charge("review"))(command)
      : undefined;
  const guard = {
    projectId: options.projectId,
    cwd: options.cwd,
    approve: options.approve,
    trusting: mode === "bypassPermissions",
    review,
    allowCommand: options.serverCommands
      ? (command: string) => /^ide\.agent\.(?:bots?|jobs?)\./.test(command)
      : undefined,
  };
  const skills = side ? [] : skillsForRole(await listSkills(options.cwd), options.role?.skills);
  const projectWidgets =
    side || !(await featureEnabled("projector", "widgets", options.features))
      ? []
      : await trustedProjectWidgets(options.projectId);
  const own = side
    ? createSideTools({
        commands: options.commands,
        chat: options.chat,
        scope: options.scope,
      })
    : createAgentTools({
        cwd: options.cwd,
        projectId: options.projectId,
        botId: options.role?.botId,
        commands: options.commands,
        signal: options.abort,
        ask: options.ask,
        secret: options.secret,
        guard,
        skills,
        runTask: taskRunnerFor({
          cwd: options.cwd,
          projectId: options.projectId,
          selection: options.selection,
          role: options.role,
          signal: options.abort,
          emit: options.emit,
        }),
        onOutput: (id, chunk) => options.emit("tool-output", { id, chunk }),
        onProject: (project) => {
          added.push(project);
          options.emit("project", project);
        },
      });

  const earlier = splitAtCompaction(options.history ?? []);
  if (!side && options.message.trim() === COMPACT_COMMAND) {
    await compactChat(
      quietModel,
      earlier,
      options,
      activeResolved,
      DEFAULT_CONTEXT_SIZE,
      charge("compaction"),
    );
    return;
  }
  const { recent, summary } = side
    ? { recent: earlier.turns, summary: earlier.summary }
    : await compactHistory(quietModel, earlier.turns, {
        signal: options.abort,
        base: earlier.summary,
        onStart: () => options.emit("status", { phase: "compacting" }),
        onUsage: charge("compaction"),
      });
  const mcp: McpConnection = side
    ? { tools: {}, problems: [], servers: [], close: async () => {} }
    : await connectMcp(options.cwd, guard, options.abort, options.role?.mcp);
  open.close = mcp.close;
  const hooks = side ? [] : await loadHooks(options.cwd, guard);
  const started = Date.now();
  const tools = side
    ? own
    : (withGuards(withHooks({ ...mcp.tools, ...own }, hooks, options.cwd), options) as typeof own);
  const messages: ModelMessage[] = toMessages(recent);
  const sideMessage = await userMessage(
    side ? options.message : expandSlash(options.message, skills),
    options.parts,
  );
  const previous = messages.at(-1);
  if (
    side &&
    previous?.role === "user" &&
    typeof previous.content === "string" &&
    typeof sideMessage.content === "string"
  ) {
    messages[messages.length - 1] = {
      role: "user",
      content: `${previous.content}\n\n[Отдельный вопрос в сторону, не часть основного задания]\n${sideMessage.content}`,
    };
  } else messages.push(sideMessage);

  options.emit("status", {
    phase: routerId ? "routing" : "thinking",
    backend: "projector",
    provider: activeResolved.name,
    model: activeResolved.model,
    ...(routerId
      ? {
          router: routerName ?? routerId,
          candidate: initialTarget.candidateId,
          reason: initialTarget.reason,
        }
      : {}),
  });
  if (!side) {
    const controlSelection = routerId
      ? { ...options.selection, provider: `${activeResolved.id}:${activeResolved.modelName}` }
      : options.selection;
    options.emit("controls", { controls: await controls(controlSelection ?? {}) });
  }

  const system = side
    ? sideSystem(options.cwd, summary)
    : await projectorSystem(options, {
        projectWidgets,
        skills,
        mcp,
        summary,
      });
  const budget = turnBudget(side ? SIDE_LIMITS : undefined);
  const wanted = options.selection?.[THINKING];
  const answer = await streamProjectorAnswer({
    targets,
    modelFor: (target, id) => createChatModel(target, id, automaticCompaction, sessionId),
    allowProviderFallback: !routerId,
    wanted,
    system,
    messages,
    tools,
    input,
    budget,
    options,
    onLimit: (failedTarget, failure) => recordTurnLimit(routePlan, failedTarget, failure),
    onTargetSwitch: (nextTarget) => {
      activeResolved = nextTarget.resolved;
      quietModel = quietModelFor(activeResolved, automaticCompaction, sessionId);
      if (!side) {
        void controls({
          ...options.selection,
          provider: `${activeResolved.id}:${activeResolved.modelName}`,
        })
          .then((list) => options.emit("controls", { controls: list }))
          .catch(() => {});
      }
    },
  });
  if (!answer) return;
  let { text } = answer;
  const { requests, firstRequest, price, resolved: answeredProvider } = answer;

  input.close();
  try {
    // Providers that cache the prompt prefix report it; the chat shows the share served from cache.
    const total = requests.map(tokensOf).reduce(
      (sum, item) => ({
        input: sum.input + item.input,
        output: sum.output + item.output,
        cacheRead: sum.cacheRead + item.cacheRead,
        cacheWrite: sum.cacheWrite + item.cacheWrite,
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    );
    if (total.input + total.cacheRead + total.cacheWrite + total.output)
      options.emit("usage", {
        ...total,
        first: firstRequest,
        ...(price ? { cost: costOf(total, price) } : {}),
      });
  } catch {
    // No usage, no tooltip.
  }
  // Each step resends the conversation, so summing their input usage
  // counts the same prefix again. The last request is the window.
  const used = contextOf(requests);
  if (used)
    options.emit("context", {
      used,
      size: answeredProvider.contextTokens ?? DEFAULT_CONTEXT_SIZE,
      model: answeredProvider.model,
    });
  const stopped = budget.reason();
  if (stopped) {
    const note = budgetNote(budget.reason(), side ? SIDE_LIMITS : undefined);
    text += note;
    options.emit("text", { text: note });
  }

  options.emit("done", {
    text: text.trim(),
    added: added.map((item) => item.id),
    stopped,
  });
  if (!side)
    await runStopHooks(hooks, options.cwd, { seconds: (Date.now() - started) / 1000, text });
}

/** Runs registered agent-guards before each tool execution; `ask` fails closed without `approve`. */
function withGuards(
  tools: Record<string, { execute?: (input: unknown, context: never) => unknown }>,
  options: AgentRunOptions,
) {
  const wrapped: typeof tools = {};
  for (const [name, item] of Object.entries(tools)) {
    const runTool = item.execute;
    if (!runTool) {
      wrapped[name] = item;
      continue;
    }
    wrapped[name] = {
      ...item,
      execute: async (input: unknown, context: never) => {
        const outcome = await evaluateAgentGuards({
          agent: "projector",
          tool: name,
          input,
          cwd: options.cwd,
          projectId: options.projectId,
          signal: options.abort,
        });
        if (outcome.decision === "deny")
          throw new Error(
            `Охранник запретил вызов (${outcome.source ?? "guard"}): ${outcome.reason ?? "запрещено"}`,
          );
        if (outcome.decision === "ask") {
          if (!options.approve)
            throw new Error(
              `Охранник требует подтверждения (${outcome.source ?? "guard"}), но канал подтверждения недоступен`,
            );
          const approved = await options
            .approve({
              tool: name,
              input:
                input && typeof input === "object" && !Array.isArray(input)
                  ? (input as Record<string, unknown>)
                  : { value: input },
              title: `Подтвердить вызов ${name}`,
              detail: outcome.reason
                ? `Охранник (${outcome.source}): ${outcome.reason}`
                : undefined,
            })
            .catch(() => false);
          if (approved === false)
            throw new Error(
              `Вызов отклонён пользователем по запросу охранника (${outcome.source ?? "guard"})`,
            );
        }
        return runTool(input, context);
      },
    };
  }
  return wrapped;
}

/** The Projector IDE assistant on the active OpenAI-compatible provider. */
export const projectorBackend: AgentBackend = {
  id: "projector",
  label: "Projector",
  builtin: true,
  needsClientHistory: true,
  routingTelemetry: true,
  primaryControlId: "provider",
  globalControls: true,
  capabilities: {
    hosted: true,
    inject: true,
    compact: { command: COMPACT_COMMAND, hintAt: 0.8, autoAt: 0.9 },
  },
  controls: () => controls(),
  commands: async (cwd) => [
    { name: COMPACT_COMMAND.slice(1), description: "Сжать историю разговора в сводку" },
    ...(await listSkills(cwd || undefined)).map((item) => ({
      name: item.name,
      description: item.description,
      hint: item.hint,
    })),
  ],
  run,
};
