import { CommandError, StateFailureError } from "../errors.js";
import { ballot, guessers, matched } from "../rules.js";
import { finishVoting } from "../scoring.js";
import type {
  CommandResult,
  GameCommand,
  GameState,
  PlayerId,
  RoundId,
} from "../types.js";

export class SubmitVote implements GameCommand {
  readonly type = "SubmitVote";

  constructor(
    private readonly roundId: RoundId,
    private readonly playerId: PlayerId,
    private readonly promptIndex: number,
  ) {}

  apply(state: GameState): CommandResult {
    const currentRound = state.currentRound;
    if (!currentRound || currentRound.id !== this.roundId) {
      return { kind: "rejected", error: new CommandError("Round not active") };
    }

    const round = currentRound.state;

    if (round.votes?.[this.playerId] === this.promptIndex) return { kind: "ok", state };
    if (round.phase !== "voting") {
      return { kind: "rejected", error: new CommandError("Not in voting phase") };
    }

    if (!round.shuffleOrder || round.shuffleOrder.length === 0) {
      return {
        kind: "failedRound",
        state,
        error: new StateFailureError("Shuffle order missing in voting phase"),
      };
    }

    if (!round.players.includes(this.playerId)) {
      return { kind: "rejected", error: new CommandError("Player not in round") };
    }

    if (round.activePlayer === this.playerId) {
      return { kind: "rejected", error: new CommandError("Active player cannot vote") };
    }

    if (
      !Number.isInteger(this.promptIndex) ||
      this.promptIndex < 0 ||
      this.promptIndex >= round.shuffleOrder.length
    ) {
      return { kind: "rejected", error: new CommandError("Invalid vote index") };
    }

    if (
      matched(round, this.playerId) ||
      ballot(round)[this.promptIndex]?.authors.includes(this.playerId)
    )
      return { kind: "rejected", error: new CommandError("Ineligible vote") };
    const votes = round.votes ?? {};
    const existing = votes[this.playerId];
    if (typeof existing === "number") {
      return {
        kind: "rejected",
        error: new CommandError("Vote already submitted with different value"),
      };
    }

    const updatedVotes = { ...votes, [this.playerId]: this.promptIndex };
    const updated = { ...round, votes: updatedVotes };
    const complete = guessers(round).every(
      (id) =>
        matched(round, id) || Object.prototype.hasOwnProperty.call(updatedVotes, id),
    );
    return {
      kind: "ok",
      state: {
        ...state,
        currentRound: {
          ...currentRound,
          state: complete ? finishVoting(updated) : updated,
        },
      },
    };
  }
}
