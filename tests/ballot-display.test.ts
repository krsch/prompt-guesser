import { expect, it } from "vitest";

import { displayBallot } from "../packages/frontend/ballot.js";

it("keeps the shuffled order on refresh and preserves vote indices", () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string): string | null => saved.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      saved.set(key, value);
    },
  };
  const entries = [
    { index: 0, text: "A" },
    { index: 1, text: "B" },
    { index: 2, text: "C" },
  ];
  const values = [0.8, 0.2, 0.5];
  const first = displayBallot(entries, "round1", storage, () => values.shift() ?? 0);
  expect(first.map((entry) => entry.index)).toEqual([1, 2, 0]);
  expect(first[0]).toEqual({ index: 1, text: "B" });
  expect(displayBallot(entries, "round1", storage, () => 0)).toEqual(first);
  expect(displayBallot(entries, "round2", storage, () => 0)).toEqual(entries);
  expect(saved.get("round1")).not.toContain("B");
});
