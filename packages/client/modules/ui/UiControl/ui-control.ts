/** Public ref API; render-function setup does not infer expose() in InstanceType. */
export interface UiControlHandle {
  readonly element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | undefined;
  focus(options?: FocusOptions): void;
  select(): void;
}
