export type ProxyMode = "auto" | "on" | "off";
export type ProxyState = "idle" | "connecting" | "ready" | "error";
export type LoadPhase = "idle" | "loading" | "ready" | "error";

export interface PageError {
  status?: number;
  message: string;
  url?: string;
}

export type StageOverlay =
  | "proxy-connecting"
  | "proxy-error"
  | "proxy-unsupported"
  | "page-error"
  | "page-loading"
  | null;
