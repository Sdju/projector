/** External CLI agent shown in the onboarding wizard. */
export interface OnboardingAgentItem {
  backend: string;
  program: string;
  title: string;
  caption: string;
  enabled: boolean;
  installed: boolean;
}

/** Official agent plugin entry shown in the onboarding catalog. */
export interface OnboardingCatalogPlugin {
  name: string;
  version: string;
  description: string;
  source: string;
  build: boolean;
  installed: boolean;
  enabled: boolean;
  trusted: boolean;
  requiresTrust: boolean;
}

/** Shared onboarding API payload returned by check, complete, skip, and reset endpoints. */
export interface OnboardingState {
  completed: boolean;
  needsOnboarding: boolean;
  agents: OnboardingAgentItem[];
  catalogPlugins: OnboardingCatalogPlugin[];
  configuredProviders: number;
  hasAnySubscription: boolean;
}
