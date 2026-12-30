import type { ImageFailure } from "../../domain/ports/ImageGenerator.js";
import { CommandError } from "../errors.js";
import { validImageUrl } from "../rules.js";
import { skipRound } from "../scoring.js";
import type { CommandResult, GameCommand, GameState, RoundId } from "../types.js";

export class SetRoundImage implements GameCommand {
  readonly type = "SetRoundImage";

  constructor(
    private readonly roundId: RoundId,
    private readonly imageUrl: string | null,
    private readonly failure: ImageFailure = "image_failure",
  ) {}

  apply(state: GameState): CommandResult {
    const currentRound = state.currentRound;
    if (!currentRound || currentRound.id !== this.roundId) {
      return { kind: "rejected", error: new CommandError("Round not active") };
    }

    const round = currentRound.state;
    if (round.phase !== "generating") {
      return {
        kind: "rejected",
        error: new CommandError("Round is not generating an image"),
      };
    }
    const nextRound =
      this.imageUrl && validImageUrl(this.imageUrl)
        ? { ...round, imageUrl: this.imageUrl, phase: "guessing" as const }
        : skipRound(round, this.failure);

    return {
      kind: "ok",
      state: { ...state, currentRound: { ...currentRound, state: nextRound } },
    };
  }
}
