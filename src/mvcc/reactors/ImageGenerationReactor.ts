import {
  ImageGenerationError,
  type ImageFailure,
  type ImageGenerator,
} from "../../domain/ports/ImageGenerator.js";
import { SetRoundImage } from "../commands/SetRoundImage.js";
import { CommandError } from "../errors.js";
import type { GameStateChange } from "../GameStore.js";
import type { GameReactor, GameReactorContext } from "../reactors.js";
import type { GameState } from "../types.js";

export class ImageGenerationReactor implements GameReactor {
  constructor(private readonly imageGenerator: ImageGenerator) {}

  async handle(
    change: GameStateChange,
    ctx: GameReactorContext,
    _resultKind: "ok" | "failedRound",
  ): Promise<void> {
    const before = change.before.currentRound?.state;
    const after = change.after.currentRound?.state;
    if (after?.phase !== "generating") return;
    if (before?.id === after.id && before.phase === "generating") return;

    // A slow provider must not block the prompt acknowledgement or the round timer.
    void this.generate(after.originalPrompt, after.id, change.after, ctx).catch(
      (error: unknown) => {
        if (error instanceof CommandError) return; // A timeout or newer round won the race.
        ctx.logger.error("Unable to apply image result", { roundId: after.id, error });
      },
    );
  }

  private async generate(
    prompt: string,
    roundId: string,
    game: GameState,
    ctx: GameReactorContext,
  ): Promise<void> {
    let failure: ImageFailure = "image_failure";
    let imageUrl: string | null;
    try {
      imageUrl = await this.imageGenerator.generate(prompt, {
        host: game.lobby.host,
        openRouterBilling: game.lobby.config.openRouterBilling,
        config: game.lobby.config.imageGeneration,
      });
    } catch (error) {
      if (error instanceof ImageGenerationError) failure = error.reason;
      imageUrl = null;
    }
    await ctx.service.run(game.id, new SetRoundImage(roundId, imageUrl, failure));
  }
}
