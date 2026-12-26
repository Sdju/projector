export type AgentTargetValue =
  | { kind: "default" }
  | { kind: "model"; value: string }
  | { kind: "router"; id: string }
  | { kind: "role"; id: string };

export interface AgentTargetOption {
  value: string;
  label: string;
}

export function encodeAgentTarget(target: AgentTargetValue): string {
  switch (target.kind) {
    case "default":
      return "";
    case "router":
      return target.id ? `router:${target.id}` : "";
    case "role":
      return target.id ? `role:${target.id}` : "";
    case "model":
      return target.value ? `model:${target.value}` : "";
  }
}

export function decodeAgentTarget(raw: string): AgentTargetValue {
  const value = raw.trim();
  if (!value) return { kind: "default" };
  if (value.startsWith("router:")) {
    const id = value.slice("router:".length).trim();
    return id ? { kind: "router", id } : { kind: "default" };
  }
  if (value.startsWith("role:")) {
    const id = value.slice("role:".length).trim();
    return id ? { kind: "role", id } : { kind: "default" };
  }
  if (value.startsWith("model:")) {
    const model = value.slice("model:".length).trim();
    return model ? { kind: "model", value: model } : { kind: "default" };
  }
  return { kind: "model", value };
}

export function sameAgentTarget(a: AgentTargetValue, b: AgentTargetValue): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "default") return true;
  if (a.kind === "model" && b.kind === "model") return a.value === b.value;
  if (a.kind === "router" && b.kind === "router") return a.id === b.id;
  if (a.kind === "role" && b.kind === "role") return a.id === b.id;
  return false;
}

export function serviceRoleTarget(role: {
  routerId?: string;
  selection?: { provider?: string };
}): AgentTargetValue {
  if (role.routerId) return { kind: "router", id: role.routerId };
  if (role.selection?.provider) return { kind: "model", value: role.selection.provider };
  return { kind: "default" };
}
