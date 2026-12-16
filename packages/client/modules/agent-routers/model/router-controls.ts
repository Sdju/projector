import { primaryControlIdOf } from "../../agents-integration/catalog/index.ts";
import type { AgentRouterCandidate } from "@ai-projector/core/modules/agent-router/index.ts";
import type { RouterControl } from "./routers.ts";

/** The control that chooses a model/provider for a backend in the loaded controls list. */
export function modelControlFor(
  backend: string,
  controls: readonly RouterControl[] = [],
): RouterControl | undefined {
  const preferred = primaryControlIdOf(backend);
  return (
    controls.find((item) => item.id === preferred) ??
    controls.find((item) => item.id === "provider") ??
    controls.find((item) => item.id === "model" || item.category === "model")
  );
}

export function extraControlsFor(
  backend: string,
  controls: readonly RouterControl[] = [],
): RouterControl[] {
  const model = modelControlFor(backend, controls);
  return controls.filter((control) => control !== model && control.options?.length);
}

export function candidateModelValue(
  candidate: AgentRouterCandidate,
  controls: readonly RouterControl[] = [],
): string {
  const control = modelControlFor(candidate.backend, controls);
  if (control) return candidate.selection?.[control.id] ?? "";
  return (
    candidate.selection?.[primaryControlIdOf(candidate.backend)] ??
    candidate.selection?.provider ??
    candidate.selection?.model ??
    ""
  );
}
