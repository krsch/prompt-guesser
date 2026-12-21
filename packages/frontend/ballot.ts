export interface BallotEntry {
  readonly index: number;
  readonly text: string;
}

// Only the permutation is cached. Always use the latest server text and vote index.
export function displayBallot(
  entries: readonly BallotEntry[],
  key: string,
  storage: Pick<Storage, "getItem" | "setItem">,
  random: () => number = Math.random,
): readonly BallotEntry[] {
  const saved = storage.getItem(key);
  if (saved) {
    const order = saved.split(",").map(Number);
    if (
      order.length === entries.length &&
      new Set(order).size === entries.length &&
      order.every((i) => Number.isInteger(i) && i >= 0 && i < entries.length)
    ) {
      return order.flatMap((i) => entries[i] ?? []);
    }
  }
  const shuffled = entries
    .map((entry, position) => ({ entry, position, rank: random() }))
    .sort((a, b) => a.rank - b.rank);
  storage.setItem(key, shuffled.map((item) => item.position).join(","));
  return shuffled.map((item) => item.entry);
}
