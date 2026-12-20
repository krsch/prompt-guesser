import { CommandError } from "../errors.js";
import { comparisonKey, decoyAuthors, guessers, matched } from "../rules.js";
import { resolveSubmissions } from "../scoring.js";
import type {
  CommandResult,
  GameCommand,
  GameState,
  PlayerId,
  RoundId,
  RoundState,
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
    const prompts = round.prompts ?? {};
    const correct = key === comparisonKey(prompts[round.activePlayer] ?? "");
    if (
      this.playerId !== round.activePlayer &&
      ((correct && matched(round, this.playerId)) ||
        prompts[this.playerId] === this.prompt)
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

    if (Object.prototype.hasOwnProperty.call(prompts, this.playerId))
      return {
        kind: "rejected",
        error: new CommandError("Prompt already submitted with different content"),
      };
    const updated: RoundState = correct
      ? { ...round, matches: { ...round.matches, [this.playerId]: this.prompt } }
      : {
          ...round,
          prompts: { ...prompts, [this.playerId]: this.prompt },
          decoyOrder: [...decoyAuthors(round), this.playerId],
        };
    const nextRound = guessers(updated).every(
      (id) => typeof updated.prompts?.[id] === "string",
    )
      ? resolveSubmissions(updated)
      : updated;

    const nextState: GameState = {
      ...state,
      currentRound: { ...currentRound, state: nextRound },
    };

    return { kind: "ok", state: nextState };
  }
}
