import { expect, it } from "vitest";

import { results } from "../packages/frontend/results.js";
import type { VisibleRoundState } from "../src/mvcc/visibility.js";

const round: VisibleRoundState = {
  id: "round",
  phase: "finished",
  outcome: "scored",
  activePlayer: "host",
  players: ["host", "a", "b", "c", "d", "e"],
  options: [
    { authors: ["a", "b"], text: "Beach" },
    { authors: ["host"], text: "Lake" },
    { authors: ["c"], text: "Ocean" },
  ],
};

it("credits shared decoys by ballot index and preserves independent match credit", () => {
  const reveal = results({
    ...round,
    matches: { a: "lake!" },
    votes: { b: 1, c: 0, d: 0, e: 0 },
  });
  expect(reveal.options[0]?.voters).toEqual(["c", "d", "e"]);
  expect(reveal.options[1]?.original).toBe(true);
  expect(reveal.reason("a")).toBe("Independent match +3 · Decoy +2");
  expect(reveal.reason("b")).toBe("Correct vote +3 · Decoy +2");
  expect(reveal.reason("host")).toBe("Prompt giver +3");
});
it("distinguishes a missed vote from an all-wrong vote", () => {
  const votes = { a: 2, b: 2, c: 0, d: 0 };
  expect(results({ ...round, votes }).reason("e")).toBe("No vote");
  const reveal = results({ ...round, votes: { ...votes, e: 2 } });
  expect(reveal.reason("host")).toBe("Unanimous result +0");
  expect(reveal.reason("c")).toBe("Unanimous result +2 · Decoy +3");
});
it("explains skipped voting and unanimous matches with replacement decoys", () => {
  const options = round.options?.slice(0, 2) ?? [];
  const one = results({ ...round, options, matches: { a: "Lake" } });
  expect(one.reason("a")).toBe("Independent match +3 · Decoy +1");
  expect(one.reason("b")).toBe("No match · Decoy +1");
  const all = results({
    ...round,
    matches: { a: "Lake", b: "Lake", c: "Lake", d: "Lake", e: "Lake" },
  });
  expect(all.reason("a")).toBe("Independent match +2");
  expect(all.summary).toContain("No vote needed");
});
