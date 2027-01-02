import type { ImageGenerationConfig, OpenRouterBilling } from "../GameConfig.js";

export const imageFailures = [
  "image_failure",
  "image_timeout",
  "image_credits",
  "image_auth",
  "image_moderation",
  "image_rate_limit",
  "image_unavailable",
  "image_settings",
  "image_network",
] as const;
export type ImageFailure = (typeof imageFailures)[number];

export class ImageGenerationError extends Error {
  constructor(
    readonly reason: ImageFailure,
    message: string = reason,
  ) {
    super(message);
  }
}

export interface ImageGenerationOptions {
  readonly host: string;
  readonly openRouterBilling?: OpenRouterBilling;
  readonly config: ImageGenerationConfig;
}

export interface ImageGenerator {
  generate(prompt: string, options: ImageGenerationOptions): Promise<string>;
}
