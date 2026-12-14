export { default as StartTab } from "./StartTab.vue";
export {
  completeOnboardingRequest,
  fetchOnboardingState,
  resetOnboardingRequest,
  skipOnboardingRequest,
  type OnboardingAgentItem,
  type OnboardingCatalogPlugin,
  type OnboardingState,
} from "./api.ts";
export {
  choosePostOnboardingTarget,
  initialAgentSelection,
  isProviderConfigured,
  SETUP_ASSIST_PROMPT,
  useOnboarding,
  type OnboardingChatTarget,
} from "./model.ts";
