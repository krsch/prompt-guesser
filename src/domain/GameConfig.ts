export interface ImageSettings {
  readonly systemPrompt?: string;
  readonly aspectRatio?: string;
  readonly resolution?: string;
}

export type ImageGenerationConfig =
  | { readonly provider: "mock" }
  | { readonly provider: "replay"; readonly imageUrl: string }
  | {
      readonly provider: "openai";
      readonly model: string;
      readonly systemPrompt?: string;
    }
  | ({ readonly provider: "openrouter"; readonly model: string } & ImageSettings);

export type OpenRouterBilling = "personal" | "server";
export interface GameConfig {
  readonly openRouterBilling: OpenRouterBilling;
  readonly botVision: boolean;
  readonly imageGeneration: ImageGenerationConfig;
  readonly totalRounds: number;
  readonly promptDurationMs: number;
  readonly generatingDurationMs: number;
  readonly guessingDurationMs: number;
  readonly votingDurationMs: number;
}

export type GameConfigOverrides = Partial<GameConfig>;

export function createGameConfig(overrides: GameConfigOverrides = {}): GameConfig {
  return {
    openRouterBilling: overrides.openRouterBilling ?? "personal",
    botVision: overrides.botVision ?? false,
    imageGeneration: overrides.imageGeneration ?? { provider: "mock" },
    totalRounds: overrides.totalRounds ?? 3,
    promptDurationMs: overrides.promptDurationMs ?? 45_000,
    generatingDurationMs: overrides.generatingDurationMs ?? 120_000,
    guessingDurationMs: overrides.guessingDurationMs ?? 60_000,
    votingDurationMs: overrides.votingDurationMs ?? 45_000,
  };
}
