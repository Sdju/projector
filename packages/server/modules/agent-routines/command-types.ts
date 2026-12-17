export interface BotCommandSpec {
  id: string;
  title: string;
  description: string;
  arguments?: Record<string, string>;
  run(
    args: Record<string, unknown>,
    context: { botId: string; projectId: string },
  ): Promise<unknown>;
}

export const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
