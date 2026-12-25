import type {
  OnboardingAgentItem,
  OnboardingCatalogPlugin,
  OnboardingState,
} from "@ai-projector/core/modules/onboarding/index.ts";
import { deviceUrl } from "../../common/utilities/device-url.ts";

export type { OnboardingAgentItem, OnboardingCatalogPlugin, OnboardingState };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(deviceUrl(path), {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось обновить состояние настройки");
  return data;
}

export function fetchOnboardingState(
  options: { checkOnly?: boolean } = {},
): Promise<OnboardingState> {
  return request<OnboardingState>(
    options.checkOnly ? "/api/onboarding?check=1" : "/api/onboarding",
  );
}

export function completeOnboardingRequest(enabledBackends?: string[]): Promise<OnboardingState> {
  return request<OnboardingState>("/api/onboarding/complete", {
    method: "POST",
    body: JSON.stringify(enabledBackends === undefined ? {} : { enabledBackends }),
  });
}

export function skipOnboardingRequest(): Promise<OnboardingState> {
  return request<OnboardingState>("/api/onboarding/skip", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function resetOnboardingRequest(): Promise<OnboardingState> {
  return request<OnboardingState>("/api/onboarding/reset", {
    method: "POST",
    body: JSON.stringify({}),
  });
}
