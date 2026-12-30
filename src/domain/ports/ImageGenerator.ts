import type { ImageGenerationConfig } from "../GameConfig.js";

export interface ImageGenerationOptions {
  readonly host: string;
  readonly config: ImageGenerationConfig;
}

export interface ImageGenerator {
  generate(prompt: string, options: ImageGenerationOptions): Promise<string>;
}
