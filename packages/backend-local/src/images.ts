import type { OpenAIImageGenerator } from "./adapters/OpenAIImageGenerator.js";
import { generateImage } from "./adapters/OpenRouter.js";
import { ImageGenerationError } from "./core.js";
import type {
  ImageGenerator,
  ImageGenerationOptions,
  ImageGenerationConfig,
  ImageSettings,
  OpenRouterBilling,
} from "./core.js";
import type { OpenRouterAccounts } from "./OpenRouterAccounts.js";
import type { SampleGenerator } from "./samples.js";
import type { Session } from "./session.js";

export interface ImageProviders {
  readonly sample: SampleGenerator;
  readonly accounts: OpenRouterAccounts;
  readonly openai: OpenAIImageGenerator | undefined;
  readonly previous: WeakMap<Session, string>;
}

export function selectImageConfig(
  providers: ImageProviders,
  session: Session,
  model: string,
  settings: ImageSettings = {},
  billing: OpenRouterBilling = "personal",
): ImageGenerationConfig | undefined {
  const { systemPrompt, aspectRatio, resolution } = settings;
  if ((model === "mock" || model === "replay") && systemPrompt) return undefined;
  if (["mock", "replay", "openai"].includes(model) && (aspectRatio || resolution))
    return undefined;
  switch (model) {
    case "mock":
      return { provider: "mock" };
    case "replay": {
      const imageUrl = providers.previous.get(session);
      return imageUrl ? { provider: "replay", imageUrl } : undefined;
    }
    case "openai":
      return (
        providers.openai && {
          provider: "openai",
          model: providers.openai.model,
          ...settings,
        }
      );
    default: {
      const info = providers.accounts
        .get(session.playerId, billing)
        ?.catalog.find((m) => m.id === model);
      if (
        !info ||
        (aspectRatio && !info.aspectRatios.includes(aspectRatio)) ||
        (resolution && !info.resolutions.includes(resolution))
      )
        return undefined;
      return { provider: "openrouter", model, ...settings };
    }
  }
}

export class ImageGeneratorRouter implements ImageGenerator {
  constructor(private readonly providers: ImageProviders) {}

  async generate(
    prompt: string,
    { host, config, openRouterBilling }: ImageGenerationOptions,
  ): Promise<string> {
    const { accounts, openai, previous } = this.providers;
    const input =
      "systemPrompt" in config && config.systemPrompt
        ? config.systemPrompt + "\n\n" + prompt
        : prompt;
    switch (config.provider) {
      case "mock":
        return this.providers.sample.generate(prompt);
      case "replay":
        return config.imageUrl;
      case "openai":
        if (!openai || openai.model !== config.model)
          throw new Error("OpenAI model unavailable");
        return openai.generate(input);
      case "openrouter": {
        const account = accounts.get(host, openRouterBilling);
        if (!account)
          throw new ImageGenerationError("image_auth", "OpenRouter disconnected");
        const image = await generateImage(account.key, config.model, input, config);

        previous.set(account.session, image);
        return image;
      }
    }
  }
}
