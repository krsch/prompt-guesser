import { CommandError } from "../errors.js";
import { comparisonKey } from "../rules.js";
import type {
  CommandResult,
  GameCommand,
  GameState,
  PlayerId,
  RoundId,
} from "../types.js";

export class SubmitPrompt implements GameCommand {
  readonly type = "SubmitPrompt";

  constructor(
    private readonly roundId: RoundId,
    private readonly playerId: PlayerId,
    private readonly prompt: string,
  ) {}

  apply(state: GameState): CommandResult {
    const currentRound = state.currentRound;
    if (!currentRound || currentRound.id !== this.roundId) {
      return { kind: "rejected", error: new CommandError("Round not active") };
    }

    const round = currentRound.state;

    if (!comparisonKey(this.prompt))
      return { kind: "rejected", error: new CommandError("Empty prompt") };
    if (round.activePlayer === this.playerId && round.originalPrompt === this.prompt)
      return { kind: "ok", state };
    if (round.phase !== "prompt") {
      return {
        kind: "rejected",
        error: new CommandError("Cannot submit prompt outside prompt phase"),
      };
    }

    if (round.activePlayer !== this.playerId) {
      return {
        kind: "rejected",
        error: new CommandError("Only active player may submit the prompt"),
      };
    }

    if (round.originalPrompt !== undefined) {
      return {
        kind: "rejected",
        error: new CommandError("Prompt already submitted with different content"),
      };
    }

    const nextRound = {
      ...round,
      originalPrompt: this.prompt,
    };

    const nextState: GameState = {
      ...state,
      currentRound: { ...currentRound, state: nextRound },
    };

    return { kind: "ok", state: nextState };
  }
}
