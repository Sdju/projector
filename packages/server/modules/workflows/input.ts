import {
  z,
  type WorkflowSchema,
  type WorkflowDefinition,
} from "@ai-projector/core/modules/workflows/index.ts";
import { HttpError } from "../http/index.ts";
import { readWorkflowDefaults, writeWorkflowDefaults } from "./defaults.ts";
import { resolveWorkflow } from "./loader.ts";

function isInputObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseInput(schema: WorkflowSchema<unknown> | undefined, input: unknown) {
  try {
    return schema ? schema.parse(input) : input;
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    const issues = error.issues.map((issue) => {
      const path = issue.path.map(String).join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new HttpError(400, issues.join("\n"));
  }
}

export async function setWorkflowDefaults(
  workflowId: string,
  projectId: string | undefined,
  input: unknown,
) {
  const { definition } = await resolveWorkflow(workflowId, projectId);
  if (input !== null) {
    if (!isInputObject(input)) throw new HttpError(400, "Параметры должны быть объектом");
    parseInput(definition!.input, structuredClone(input));
  }
  await writeWorkflowDefaults(projectId, workflowId, input);
}

export async function resolveRunInput(
  definition: WorkflowDefinition,
  projectId: string | undefined,
  input: unknown,
  useDefaults: boolean,
) {
  if (useDefaults && (input === undefined || isInputObject(input))) {
    const saved = (await readWorkflowDefaults(projectId))[definition.id];
    if (saved) {
      const explicit = input ?? {};
      const merged = { ...saved, ...explicit };
      if (
        definition.slot === "review.diff" &&
        "router" in explicit &&
        explicit.router &&
        !("backend" in explicit)
      )
        delete merged.backend;
      input = merged;
    }
  }
  return parseInput(definition.input, input);
}
