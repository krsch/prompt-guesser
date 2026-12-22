import { CommandError } from "../errors.js";
import { resolveSubmissions, finishVoting, skipRound } from "../scoring.js";
import type {
  CommandResult,
  GameCommand,
  GameState,
  RoundPhase,
  RoundId,
} from "../types.js";

type TimeoutPhase = Exclude<RoundPhase, "finished" | "failed">;

export class PhaseTimeout implements GameCommand {
  readonly type = "PhaseTimeout";

  constructor(
    public readonly roundId: RoundId,
    public readonly phase: TimeoutPhase,
  ) {}

  apply(state: GameState): CommandResult {
    const currentRound = state.currentRound;
    if (!currentRound || currentRound.id !== this.roundId) {
      return { kind: "rejected", error: new CommandError("Round not active") };
    }

    const round = currentRound.state;
    if (round.phase !== this.phase) {
      return { kind: "rejected", error: new CommandError("Phase already advanced") };
    }

    const nextRound =
      round.phase === "voting"
        ? finishVoting(round)
        : round.phase === "guessing"
          ? resolveSubmissions(round)
          : skipRound(round);
    return {
      kind: "ok",
      state: { ...state, currentRound: { ...currentRound, state: nextRound } },
    };
  }
}
