import { ballot, generateShuffle, guessers, matched, options } from "./rules.js";
import type { RoundState } from "./types.js";

export function resolveSubmissions(round: RoundState): RoundState {
  const unanimous = guessers(round).every((id) => matched(round, id));
  const entries = options(round);
  if (!unanimous && entries.length > 2)
    return { ...round, phase: "voting", shuffleOrder: generateShuffle(round), votes: {} };

  const scores = Object.fromEntries(
    round.players.map((id) => {
      if (unanimous) return [id, id === round.activePlayer ? 0 : 2];
      const base = id === round.activePlayer || matched(round, id) ? 3 : 0;
      return [id, base + (entries[1]?.authors.includes(id) ? 1 : 0)];
    }),
  );
  return { ...round, phase: "finished", votes: {}, scores };
}

export function finishVoting(round: RoundState): RoundState {
  const votes = round.votes ?? {};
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
  return { ...round, phase: "finished", votes, scores };
}
