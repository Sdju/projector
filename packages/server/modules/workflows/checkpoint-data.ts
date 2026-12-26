import { deserialize, serialize } from "node:v8";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import { hotState } from "../hot-state/index.ts";
import { HttpError } from "../http/index.ts";

export interface CheckpointData {
  version: string;
  values: Record<string, string>;
  rev: number;
}

// Keep full results out of WorkflowRun, including live API responses and retained runs.
export const checkpointData = hotState(
  "projectorWorkflowCheckpoints",
  () => new WeakMap<WorkflowRun, CheckpointData>(),
);

function isCheckpointable(value: unknown, seen: Set<object>): boolean {
  if (value === null || typeof value !== "object") {
    return typeof value !== "function" && typeof value !== "symbol";
  }
  if (seen.has(value)) return true;
  seen.add(value);
  const proto = Object.getPrototypeOf(value);
  if (value instanceof Date) return proto === Date.prototype;
  if (value instanceof RegExp) return proto === RegExp.prototype;
  if (value instanceof ArrayBuffer) return proto === ArrayBuffer.prototype;
  if (ArrayBuffer.isView(value)) {
    return (
      Buffer.isBuffer(value) ||
      proto === DataView.prototype ||
      proto === Object.getPrototypeOf(new Uint8Array()) ||
      Object.getPrototypeOf(proto) === Object.getPrototypeOf(Uint8Array.prototype)
    );
  }
  if (value instanceof Map) {
    if (proto !== Map.prototype) return false;
    for (const [k, v] of value) {
      if (!isCheckpointable(k, seen) || !isCheckpointable(v, seen)) return false;
    }
    return true;
  }
  if (value instanceof Set) {
    if (proto !== Set.prototype) return false;
    for (const item of value) {
      if (!isCheckpointable(item, seen)) return false;
    }
    return true;
  }
  if (Array.isArray(value)) {
    if (proto !== Array.prototype || Object.getOwnPropertySymbols(value).length > 0) return false;
    for (const key of Object.getOwnPropertyNames(value)) {
      if (key === "length") continue;
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc || !desc.enumerable || "get" in desc || "set" in desc) return false;
      if (!isCheckpointable(desc.value, seen)) return false;
    }
    return true;
  }
  if (proto !== Object.prototype && proto !== null) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const key of Object.getOwnPropertyNames(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !desc.enumerable || "get" in desc || "set" in desc) return false;
    if (!isCheckpointable(desc.value, seen)) return false;
  }
  return true;
}

export function initCheckpoints(run: WorkflowRun, version: string) {
  const data: CheckpointData = { version, values: Object.create(null), rev: 1 };
  checkpointData.set(run, data);
  return (id: string, result: unknown) => {
    // Snapshot before control returns to the script. A serialization failure must never retry a tool.
    try {
      if (!isCheckpointable(result, new Set())) return;
      data.values[id] = serialize(result).toString("base64");
      data.rev += 1;
    } catch {
      // Non-transferable results can finish normally but cannot be reused.
    }
  };
}

export function restoreCheckpoint(run: WorkflowRun, id: string): unknown {
  const values = checkpointData.get(run)?.values;
  if (values && Object.hasOwn(values, id)) {
    try {
      return deserialize(Buffer.from(values[id]!, "base64"));
    } catch {
      // Missing and unreadable results both require an explicit restart.
    }
  }
  throw new HttpError(409, `Нет полного результата шага «${id}». Начните новый запуск.`);
}

export function copyCheckpoint(
  from: WorkflowRun | undefined,
  to: WorkflowRun,
  id: string,
): boolean {
  const source = from ? checkpointData.get(from)?.values : undefined;
  const target = checkpointData.get(to);
  if (!source || !target || !Object.hasOwn(source, id)) return false;
  target.values[id] = source[id]!;
  target.rev += 1;
  return true;
}

export function attachCheckpoints(run: WorkflowRun, raw: unknown): void {
  if (
    raw &&
    typeof raw === "object" &&
    typeof (raw as { version?: unknown }).version === "string" &&
    (raw as { values?: unknown }).values &&
    typeof (raw as { values?: unknown }).values === "object" &&
    !Array.isArray((raw as { values?: unknown }).values)
  ) {
    const { version, values } = raw as { version: string; values: Record<string, string> };
    checkpointData.set(run, { version, values, rev: 0 });
  }
}

export function unpackRun(record: WorkflowRun & { checkpoints?: unknown }): WorkflowRun {
  const { checkpoints, ...run } = record;
  attachCheckpoints(run, checkpoints);
  return run;
}
