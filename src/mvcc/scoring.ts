import type { ImageFailure } from "../domain/ports/ImageGenerator.js";
import { ballot, guessers, matched } from "./rules.js";
import type {
  GuessingRound,
  VotingRound,
  ScoredRound,
  GeneratingRound,
  PromptRound,
  SkippedRound,
} from "./types.js";

export function resolveSubmissions(round: GuessingRound): VotingRound | ScoredRound {
  const unanimous = guessers(round).every((id) => matched(round, id));
  const entries = ballot(round);
  if (!unanimous && entries.length > 2) return { ...round, phase: "voting" };

  const scores = Object.fromEntries(
    round.players.map((id) => {
      if (unanimous) return [id, id === round.activePlayer ? 0 : 2];
      const base = id === round.activePlayer || matched(round, id) ? 3 : 0;
      return [id, base + (round.decoys.some((decoy) => decoy.author === id) ? 1 : 0)];
    }),
  );
  return { ...round, phase: "finished", outcome: "scored", scores };
}

export function finishVoting(round: VotingRound): ScoredRound {
  const votes = round.votes;
  const entries = ballot(round);
  const real = entries.findIndex((entry) => entry.authors.includes(round.activePlayer));
  const players = guessers(round);
  const correct = (id: string): boolean => matched(round, id) || votes[id] === real;
  const unanimous =
    players.every(correct) ||
    players.every(
      (id) => Object.prototype.hasOwnProperty.call(votes, id) && !correct(id),
    );
  const scores = Object.fromEntries(
    round.players.map((id) => {
      if (id === round.activePlayer) return [id, unanimous ? 0 : 3];
      const index = entries.findIndex((entry) => entry.authors.includes(id));
      const count = Object.values(votes).filter((vote) => vote === index).length;
      const bonus = Math.ceil(count / (entries[index]?.authors.length ?? 1));
      return [id, (unanimous ? 2 : correct(id) ? 3 : 0) + bonus];
    }),
  );
  return { ...round, phase: "finished", outcome: "scored", scores };
}

export function skipRound(
  round: PromptRound | GeneratingRound,
  imageReason: ImageFailure = "image_timeout",
): SkippedRound {
  const scores = Object.fromEntries(round.players.map((id) => [id, 0]));
  if (round.phase === "prompt")
    return {
      ...round,
      phase: "finished",
      outcome: "skipped",
      reason: "prompt_timeout",
      scores,
    };
  return { ...round, phase: "finished", outcome: "skipped", reason: imageReason, scores };
}
