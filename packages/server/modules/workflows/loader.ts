import { mkdir, stat } from "node:fs/promises";
import { createRequire, registerHooks } from "node:module";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  WORKFLOW_SLOTS,
  defineWorkflow,
  isValidWorkflowId,
  type WorkflowCatalog,
  type WorkflowDefinition,
  type WorkflowDescriptor,
  type WorkflowInputSchema,
  type WorkflowSchema,
  type WorkflowSlotBinding,
  type WorkflowSlotId,
  type WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";
import { writeFileAtomic } from "../atomic-files/index.ts";
import { HttpError } from "../http/index.ts";
import { projectRoot } from "../trusted-project-file/index.ts";
import { BUILTIN_WORKFLOWS, BUILTIN_WORKFLOW_TEMPLATES } from "./builtins.ts";
import { readWorkflowDefaults } from "./defaults.ts";
import { readSlotOverrides, userWorkflowsDir } from "./store.ts";
import { readHotState, setHotState } from "../hot-state/index.ts";
import {
  projectWorkflowTrustState,
  scanProjectWorkflowFiles,
  scanWorkflowDirectory,
} from "./trust.ts";

const requireWorkflow = createRequire(import.meta.url);
const WORKFLOW_API_SPECIFIER = "@ai-projector/workflow-api";
const WORKFLOW_HOOK_KEY = "projectorWorkflowApiHookRegistered";

function ensureWorkflowApiResolver(): void {
  if (readHotState<boolean>(WORKFLOW_HOOK_KEY)) return;
  const targetUrl = pathToFileURL(requireWorkflow.resolve(WORKFLOW_API_SPECIFIER)).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === WORKFLOW_API_SPECIFIER) {
        return { url: targetUrl, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  setHotState(WORKFLOW_HOOK_KEY, true);
}

export interface LoadedWorkflow {
  descriptor: WorkflowDescriptor;
  definition?: WorkflowDefinition<any, any>;
}

async function loadWorkflowModule(
  filePath: string,
  versionKey?: string,
): Promise<WorkflowDefinition<any, any>> {
  ensureWorkflowApiResolver();
  try {
    const resolved = requireWorkflow.resolve(filePath);
    delete requireWorkflow.cache[resolved];
  } catch {
    // ignore: file may not be resolvable via CJS require
  }
  const moduleUrl = pathToFileURL(filePath);
  if (versionKey) {
    moduleUrl.searchParams.set("v", versionKey);
  }
  // oxlint-disable-next-line feod-structure/layer-imports -- User and project workflow scripts are intentionally loaded by runtime file URL with a content-hash cache buster.
  const mod = (await import(/* @vite-ignore */ moduleUrl.href)) as
    | Record<string, unknown>
    | WorkflowDefinition<any, any>;
  const candidate =
    mod && typeof mod === "object" && "default" in mod
      ? (mod.default as WorkflowDefinition<any, any>)
      : (mod as WorkflowDefinition<any, any>);
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Файл workflow должен экспортировать объект через default export.");
  }
  return defineWorkflow(candidate);
}

async function loadUserWorkflows(): Promise<LoadedWorkflow[]> {
  const dir = userWorkflowsDir();
  const exists = await stat(dir).then(
    (info) => info.isDirectory(),
    () => false,
  );
  if (!exists) return [];

  const files = await scanWorkflowDirectory(dir, dir);
  const items: LoadedWorkflow[] = [];
  for (const file of files) {
    try {
      const definition = await loadWorkflowModule(file.fullPath, file.hash);
      items.push({
        definition,
        descriptor: {
          id: definition.id,
          title: definition.title,
          description: definition.description,
          launchForm: definition.launchForm,
          source: "user",
          slot: definition.slot,
          filePath: file.fullPath,
          trusted: true,
          hash: file.hash,
        },
      });
    } catch (error) {
      const fallbackId = `user/${basename(file.name, extname(file.name))}`;
      items.push({
        descriptor: {
          id: fallbackId,
          title: file.name,
          source: "user",
          filePath: file.fullPath,
          trusted: true,
          hash: file.hash,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
  return items;
}

async function loadProjectWorkflows(projectId: string): Promise<{
  items: LoadedWorkflow[];
  trust: WorkflowCatalog["projectTrust"];
}> {
  const trustState = await projectWorkflowTrustState(projectId);
  if (!trustState.exists) {
    return {
      items: [],
      trust: { present: false, trusted: false, revoked: false },
    };
  }
  const scan = await scanProjectWorkflowFiles(projectId);
  const items: LoadedWorkflow[] = [];

  for (const file of scan.files) {
    if (!trustState.trusted) {
      items.push({
        descriptor: {
          id: `project/${basename(file.name, extname(file.name))}`,
          title: file.name,
          description: "Ожидает подтверждения доверия к .projector/workflows",
          source: "project",
          filePath: file.fullPath,
          trusted: false,
          revoked: trustState.revoked,
          hash: file.hash,
        },
      });
      continue;
    }

    try {
      const definition = await loadWorkflowModule(file.fullPath, file.hash);
      items.push({
        definition,
        descriptor: {
          id: definition.id,
          title: definition.title,
          description: definition.description,
          launchForm: definition.launchForm,
          source: "project",
          slot: definition.slot,
          filePath: file.fullPath,
          trusted: true,
          hash: file.hash,
        },
      });
    } catch (error) {
      items.push({
        descriptor: {
          id: `project/${basename(file.name, extname(file.name))}`,
          title: file.name,
          source: "project",
          filePath: file.fullPath,
          trusted: true,
          hash: file.hash,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  return {
    items,
    trust: {
      present: true,
      trusted: trustState.trusted,
      revoked: trustState.revoked,
      hash: trustState.hash,
    },
  };
}

export async function loadAllWorkflows(projectId?: string): Promise<{
  items: LoadedWorkflow[];
  projectTrust?: WorkflowCatalog["projectTrust"];
}> {
  const builtins: LoadedWorkflow[] = BUILTIN_WORKFLOWS.map((definition) => ({
    definition,
    descriptor: {
      id: definition.id,
      title: definition.title,
      description: definition.description,
      launchForm: definition.launchForm,
      source: "builtin" as WorkflowSource,
      slot: definition.slot,
      trusted: true,
      forkable: Boolean(BUILTIN_WORKFLOW_TEMPLATES[definition.id]),
    },
  }));

  const [userItems, projectData] = await Promise.all([
    loadUserWorkflows(),
    projectId ? loadProjectWorkflows(projectId) : Promise.resolve(undefined),
  ]);

  return {
    items: [...builtins, ...userItems, ...(projectData?.items ?? [])],
    projectTrust: projectData?.trust,
  };
}

export async function getWorkflowCatalog(projectId?: string): Promise<WorkflowCatalog> {
  const [{ items, projectTrust }, overrides, defaults] = await Promise.all([
    loadAllWorkflows(projectId),
    readSlotOverrides(),
    readWorkflowDefaults(projectId),
  ]);

  const bindings: WorkflowSlotBinding[] = [];
  for (const slot of WORKFLOW_SLOTS) {
    const override = overrides[slot.id];
    if (override) {
      bindings.push({ slot: slot.id, workflowId: override, override: true });
    } else if (slot.builtinWorkflowId) {
      bindings.push({ slot: slot.id, workflowId: slot.builtinWorkflowId, override: false });
    }
  }

  return {
    workflows: items.map(({ descriptor, definition }) => ({
      ...descriptor,
      ...(definition && defaults[descriptor.id] && { savedInput: defaults[descriptor.id] }),
      ...(definition?.input && { inputSchema: describeInputSchema(definition.input) }),
    })),
    slots: [...WORKFLOW_SLOTS],
    bindings,
    projectTrust,
  };
}

function describeInputSchema(input: WorkflowSchema<unknown>): WorkflowInputSchema | null {
  const schema = input as typeof input & {
    toJSONSchema?(options: { io: "input"; unrepresentable: "any" }): unknown;
  };
  try {
    const description = schema.toJSONSchema?.({ io: "input", unrepresentable: "any" });
    if (description && typeof description === "object" && !Array.isArray(description)) {
      return JSON.parse(JSON.stringify(description)) as WorkflowInputSchema;
    }
  } catch {
    // A parser can still accept runtime inputs even when it cannot describe them as JSON Schema.
  }
  return null;
}

export async function resolveWorkflow(
  workflowId: string,
  projectId?: string,
): Promise<LoadedWorkflow> {
  const { items } = await loadAllWorkflows(projectId);
  const match = items.find((item) => item.descriptor.id === workflowId);
  if (!match) throw new HttpError(404, `Workflow "${workflowId}" не найден.`);
  if (!match.descriptor.trusted) {
    throw new HttpError(
      403,
      `Workflow "${workflowId}" находится в .projector/workflows и требует подтверждения доверия.`,
    );
  }
  if (match.descriptor.error || !match.definition) {
    throw new HttpError(
      422,
      `Не удалось загрузить workflow "${workflowId}": ${match.descriptor.error ?? "ошибка модуля"}`,
    );
  }
  return match;
}

export async function resolveSlotWorkflow(
  slot: WorkflowSlotId,
  projectId?: string,
): Promise<LoadedWorkflow | undefined> {
  const overrides = await readSlotOverrides();
  const slotSpec = WORKFLOW_SLOTS.find((item) => item.id === slot);
  const targetId = overrides[slot] ?? slotSpec?.builtinWorkflowId;
  if (!targetId) return undefined;
  return resolveWorkflow(targetId, projectId);
}

export async function forkWorkflow(options: {
  sourceId: string;
  target: "user" | "project";
  projectId?: string;
  fileName?: string;
  newId?: string;
}): Promise<{ filePath: string; workflowId: string }> {
  const template = BUILTIN_WORKFLOW_TEMPLATES[options.sourceId];
  if (!template) {
    throw new HttpError(404, `Для workflow "${options.sourceId}" нет шаблона для форка.`);
  }

  const slug = (options.fileName || options.sourceId.split("/").pop() || "workflow")
    .replace(/[^a-z0-9._-]/gi, "-")
    .replace(/\.ts$/i, "");
  const fileName = `${slug}.ts`;
  const newId = options.newId?.trim() || `${options.target}/${slug}`;
  if (!isValidWorkflowId(newId)) {
    throw new HttpError(400, `Некорректный идентификатор workflow: "${String(newId)}".`);
  }

  let dir: string;
  if (options.target === "project") {
    if (!options.projectId) {
      throw new HttpError(400, "Для форка в проект необходимо указать projectId.");
    }
    const root = await projectRoot(options.projectId);
    dir = join(root, ".projector", "workflows");
  } else {
    dir = userWorkflowsDir();
  }

  await mkdir(dir, { recursive: true });
  const filePath = join(dir, fileName);
  const content = template.replace(/id:\s*"[^"]+"/, `id: "${newId}"`);
  await writeFileAtomic(filePath, content, { mode: 0o644 });
  return { filePath, workflowId: newId };
}
