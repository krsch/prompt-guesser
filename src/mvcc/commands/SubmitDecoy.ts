import { CommandError } from "../errors.js";
import { comparisonKey, matched } from "../rules.js";
import { resolveSubmissions } from "../scoring.js";
import type {
  CommandResult,
  GameCommand,
  GameState,
  PlayerId,
  RoundId,
  GuessingRound,
} from "../types.js";

export class SubmitDecoy implements GameCommand {
  readonly type = "SubmitDecoy";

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

    const key = comparisonKey(this.prompt);
    if (!key) return { kind: "rejected", error: new CommandError("Empty prompt") };
    const existing = round.decoys.find((decoy) => decoy.author === this.playerId);
    const correct = key === comparisonKey(round.originalPrompt ?? "");
    if (
      this.playerId !== round.activePlayer &&
      ((correct && matched(round, this.playerId)) || existing?.text === this.prompt)
    )
      return { kind: "ok", state };
    if (round.phase !== "guessing") {
      return {
        kind: "rejected",
        error: new CommandError("Cannot submit decoy outside guessing phase"),
      };
    }

    if (!round.players.includes(this.playerId)) {
      return { kind: "rejected", error: new CommandError("Player not in round") };
    }

    if (round.activePlayer === this.playerId) {
      return {
        kind: "rejected",
        error: new CommandError("Active player cannot submit decoy"),
      };
    }

    if (existing)
      return {
        kind: "rejected",
        error: new CommandError("Prompt already submitted with different content"),
      };
    const updated: GuessingRound = correct
      ? { ...round, matches: { ...round.matches, [this.playerId]: this.prompt } }
      : {
          ...round,
          decoys: [...round.decoys, { author: this.playerId, text: this.prompt }],
        };
    const nextRound =
      updated.decoys.length === updated.players.length - 1
        ? resolveSubmissions(updated)
        : updated;

    const nextState: GameState = {
      ...state,
      currentRound: { ...currentRound, state: nextRound },
    };

    return { kind: "ok", state: nextState };
  }
}
