import type { VisibleRoundState } from "../../src/mvcc/visibility.js";

// Explain the public result. Point totals always come from the server.
export function results(round: VisibleRoundState): {
  options: Array<{
    text: string;
    authors: readonly string[];
    original: boolean;
    voters: string[];
  }>;
  matches: string[];
  summary: string;
  reason: (id: string) => string;
} {
  const options = (round.options ?? []).map((option, index) => ({
    ...option,
    original: option.authors.includes(round.activePlayer),
    voters: Object.entries(round.votes ?? {})
      .filter(([, vote]) => vote === index)
      .map(([id]) => id),
  }));
  const matches = Object.keys(round.matches ?? {});
  const guessers = round.players.filter((id) => id !== round.activePlayer);
  const original = options.find((option) => option.original);
  const correct = (id: string): boolean =>
    matches.includes(id) || !!original?.voters.includes(id);
  const matchedAll = matches.length === guessers.length;
  const skipped = matchedAll || options.length < 3;
  const allRight = guessers.every(correct);
  const allWrong = guessers.every(
    (id) => !correct(id) && round.votes?.[id] !== undefined,
  );
  const summary = matchedAll
    ? "Everyone matched independently. No vote needed."
    : skipped
      ? "Fewer than two distinct decoys. Voting skipped."
      : allRight
        ? "Everyone found the original."
        : allWrong
          ? "Every vote went to a decoy."
          : "Voting complete.";
  function reason(id: string): string {
    const giver = id === round.activePlayer;
    if (matchedAll) return giver ? "Everyone matched" : "Independent match +2";
    const uniform = !skipped && (allRight || allWrong);
    if (giver) return uniform ? "Unanimous result +0" : "Prompt giver +3";
    const option = options.find((o) => o.authors.includes(id));
    const bonus = option
      ? skipped
        ? 1
        : Math.ceil(option.voters.length / option.authors.length)
      : 0;
    const base = uniform
      ? "Unanimous result +2"
      : matches.includes(id)
        ? "Independent match +3"
        : correct(id)
          ? "Correct vote +3"
          : skipped
            ? "No match"
            : round.votes?.[id] === undefined
              ? "No vote"
              : "Incorrect vote";
    return bonus ? base + " · Decoy +" + bonus : base;
  }
  return { options, matches, summary, reason };
}
