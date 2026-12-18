import { type ComputedRef, type InjectionKey } from "vue";

/** Host of a sidebar section: the in-flow refresh button calls this instead of an overlay. */
export interface SectionRefresh {
  readonly refreshing: ComputedRef<boolean>;
  readonly command: ComputedRef<string>;
  run(): void;
}

export const sectionRefreshKey: InjectionKey<SectionRefresh> = Symbol("section-refresh");
