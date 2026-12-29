import type { OpenAIImageGenerator } from "./adapters/OpenAIImageGenerator.js";
import { generateImage } from "./adapters/OpenRouter.js";
import type {
  ImageGenerator,
  ImageGenerationOptions,
  ImageGenerationConfig,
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
): ImageGenerationConfig | undefined {
  switch (model) {
    case "mock":
      return { provider: "mock" };
    case "replay": {
      const imageUrl = providers.previous.get(session);
      return imageUrl ? { provider: "replay", imageUrl } : undefined;
    }
    case "openai":
      return providers.openai && { provider: "openai", model: providers.openai.model };
    default:
      return providers.accounts.get(session.playerId)?.catalog.includes(model)
        ? { provider: "openrouter", model }
        : undefined;
  }
}

export class ImageGeneratorRouter implements ImageGenerator {
  constructor(private readonly providers: ImageProviders) {}

  async generate(
    prompt: string,
    { host, config }: ImageGenerationOptions,
  ): Promise<string> {
    const { accounts, openai, previous } = this.providers;
    switch (config.provider) {
      case "mock":
        return this.providers.sample.generate(prompt);
      case "replay":
        return config.imageUrl;
      case "openai":
        if (!openai || openai.model !== config.model)
          throw new Error("OpenAI model unavailable");
        return openai.generate(prompt);
      case "openrouter": {
        const account = accounts.get(host);
        if (!account) throw new Error("OpenRouter disconnected");
        const image = await generateImage(account.key, config.model, prompt);

        previous.set(account.session, image);
        return image;
      }
    }
  }
}
