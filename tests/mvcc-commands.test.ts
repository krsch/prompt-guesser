import { describe, expect, it } from "vitest";

import { createGameConfig } from "../src/domain/GameConfig.js";
import { PhaseTimeout } from "../src/mvcc/commands/PhaseTimeout.js";
import { SetRoundImage } from "../src/mvcc/commands/SetRoundImage.js";
import { StartNextRound } from "../src/mvcc/commands/StartNextRound.js";
import { SubmitDecoy } from "../src/mvcc/commands/SubmitDecoy.js";
import { SubmitPrompt } from "../src/mvcc/commands/SubmitPrompt.js";
import { SubmitVote } from "../src/mvcc/commands/SubmitVote.js";
import { CommandError } from "../src/mvcc/errors.js";
import { comparisonKey, ballot } from "../src/mvcc/rules.js";
import type { GameState, PlayerId, RoundState } from "../src/mvcc/types.js";
import { assertValidGameState } from "../src/mvcc/validators.js";

describe("StartNextRound (pure)", () => {
  it("rejects when a round is already active", () => {
    const state = makeGameState({
      currentRound: {
        id: "round-1",
        state: makeRoundState({
          phase: "guessing",
          originalPrompt: "real",
          imageUrl: "https://example.com/img",
        }),
      },
    });

    const cmd = new StartNextRound("p1", "round-2", "p1", 10);
    const res = cmd.apply(state);

    expect(res.kind).toBe("rejected");
    expect((res as { error: Error }).error).toBeInstanceOf(CommandError);
  });

  it("creates a new round when idle", () => {
    const state = makeGameState();
    const cmd = new StartNextRound("p1", "round-2", "p2", 20);

    const res = cmd.apply(state);
    if (res.kind !== "ok") throw new Error("expected ok");

    expectValidState(res.state);
    expect(res.state.currentRound?.id).toBe("round-2");
    const round = res.state.currentRound?.state;
    expect(round?.phase).toBe("prompt");
    expect(round?.activePlayer).toBe("p2");
    expect(round?.decoys).toEqual([]);
    expect(round?.originalPrompt).toBeUndefined();
    expect(round?.matches).toEqual({});
    expect(round?.votes).toEqual({});
  });
});

it.each(["matches", "votes", "decoys"] as const)("rejects a round missing %s", (key) => {
  const round = makeRoundState();
  const incomplete = Object.fromEntries(
    Object.entries(round).filter(([field]) => field !== key),
  ) as unknown as RoundState;
  expect(() =>
    assertValidGameState(
      makeGameState({ currentRound: { id: round.id, state: incomplete } }),
    ),
  ).toThrow("invalid or missing " + key);
});

describe("SubmitPrompt (pure)", () => {
  it("rejects submission from non-active player", () => {
    const round = makeRoundState({ phase: "prompt" });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new SubmitPrompt(round.id, "p2", "real prompt");

    const res = cmd.apply(state);
    expect(res.kind).toBe("rejected");
  });

  it("rejects changed prompt when already set", () => {
    const round = makeRoundState({
      phase: "generating",
      originalPrompt: "real prompt",
    });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new SubmitPrompt(round.id, "p1", "other");

    const res = cmd.apply(state);
    expect(res.kind).toBe("rejected");
  });

  it("enters generation exactly once on prompt acceptance", () => {
    const round = makeRoundState({ phase: "prompt" });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new SubmitPrompt(round.id, "p1", "real prompt");

    const res = cmd.apply(state);
    if (res.kind !== "ok") throw new Error("expected ok");

    expectValidState(res.state);
    expect(res.state.currentRound?.state.originalPrompt).toBe("real prompt");
    expect(res.state.currentRound?.state.phase).toBe("generating");
    expect(cmd.apply(res.state)).toEqual({ kind: "ok", state: res.state });
    expect(new PhaseTimeout(round.id, "prompt").apply(res.state).kind).toBe("rejected");
    expect(new SubmitDecoy(round.id, "p2", "fake").apply(res.state).kind).toBe(
      "rejected",
    );
  });
});

describe("SetRoundImage (pure)", () => {
  it("rejects when prompt not yet submitted", () => {
    const round = makeRoundState({ phase: "prompt" });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new SetRoundImage(round.id, "https://img");

    const res = cmd.apply(state);
    expect(res.kind).toBe("rejected");
  });

  it("rejects when image already set with different URL", () => {
    const round = makeRoundState({
      phase: "guessing",
      originalPrompt: "real",
      imageUrl: "https://img",
    });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new SetRoundImage(round.id, "https://other");

    const res = cmd.apply(state);
    expect(res.kind).toBe("rejected");
  });

  it.each(["https://img", "data:image/png;base64,YWJj", "/api/images/sample.svg"])(
    "moves to guessing with %s",
    (url) => {
      const round = makeRoundState({ phase: "generating", originalPrompt: "real" });
      const state = makeGameState({ currentRound: { id: round.id, state: round } });
      const cmd = new SetRoundImage(round.id, url);

      const res = cmd.apply(state);
      if (res.kind !== "ok") throw new Error("expected ok");

      expectValidState(res.state);
      expect(res.state.currentRound?.state.phase).toBe("guessing");
      expect(res.state.currentRound?.state.imageUrl).toBe(url);
    },
  );
});

describe("SubmitDecoy (pure)", () => {
  it("rejects when active player attempts decoy", () => {
    const round = makeRoundState({
      phase: "guessing",
      originalPrompt: "real",
      imageUrl: "https://example.com/img",
    });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });

    const res = new SubmitDecoy(round.id, "p1", "decoy").apply(state);

    expect(res.kind).toBe("rejected");
  });

  it("rejects when submitting a different decoy twice", () => {
    const round = makeRoundState({
      phase: "guessing",
      originalPrompt: "real",
      decoys: [{ author: "p2", text: "decoy" }],
      imageUrl: "https://example.com/img",
    });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });

    const res = new SubmitDecoy(round.id, "p2", "other-decoy").apply(state);

    expect(res.kind).toBe("rejected");
  });

  it("promotes to voting when all prompts are in", () => {
    const round = makeRoundState({
      phase: "guessing",
      originalPrompt: "real",
      imageUrl: "https://example.com/img",
    });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });

    const first = new SubmitDecoy(round.id, "p2", "decoy-2").apply(state);
    if (first.kind !== "ok") throw new Error("expected ok");
    expectValidState(first.state);
    expect(first.state.currentRound?.state.phase).toBe("guessing");

    const second = new SubmitDecoy(round.id, "p3", "decoy-3").apply(first.state);
    if (second.kind !== "ok") throw new Error("expected ok");
    expectValidState(second.state);
    const nextRound = second.state.currentRound?.state;
    expect(nextRound?.phase).toBe("voting");
    if (!nextRound) throw new Error("Missing round");
    expect(ballot(nextRound).map((entry) => entry.text)).toEqual([
      "decoy-2",
      "decoy-3",
      "real",
    ]);
    expect(nextRound?.votes).toEqual({});
  });
});

describe("SubmitVote (pure)", () => {
  it("rejects duplicate vote with different value", () => {
    const round: RoundState = {
      ...makeRoundState(),
      phase: "voting" as const,
      originalPrompt: "answer",
      imageUrl: "https://example.com/img",
      decoys: [
        { author: "p3", text: "Zulu" },
        { author: "p2", text: "Beta" },
      ],
      votes: { p2: 0 },
    };
    const state = makeGameState({ currentRound: { id: round.id, state: round } });

    const res = new SubmitVote(round.id, "p2", 1).apply(state);

    expect(res.kind).toBe("rejected");
  });

  it("finalizes scores when all votes are in", () => {
    const round: RoundState = {
      ...makeRoundState(),
      phase: "voting" as const,
      originalPrompt: "answer",
      imageUrl: "https://example.com/img",
      decoys: [
        { author: "p3", text: "Zulu" },
        { author: "p2", text: "Beta" },
      ],
      votes: {},
    };
    const state = makeGameState({ currentRound: { id: round.id, state: round } });

    const afterP2 = new SubmitVote(round.id, "p2", 0).apply(state);
    if (afterP2.kind !== "ok") throw new Error("expected ok");
    expectValidState(afterP2.state);
    expect(afterP2.state.currentRound?.state.votes).toEqual({ p2: 0 });
    expect(afterP2.state.currentRound?.state.phase).toBe("voting");

    const afterP3 = new SubmitVote(round.id, "p3", 1).apply(afterP2.state);
    if (afterP3.kind !== "ok") throw new Error("expected ok");
    expectValidState(afterP3.state);
    const finished = afterP3.state.currentRound?.state;
    expect(finished?.phase).toBe("finished");
    expect(finished?.scores).toEqual({ p1: 3, p2: 4, p3: 0 });
  });
});

describe("PhaseTimeout (pure)", () => {
  it("marks prompt timeouts as finished with zero scores", () => {
    const round = makeRoundState({ phase: "prompt" });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new PhaseTimeout(round.id, "prompt");

    const res = cmd.apply(state);
    if (res.kind !== "ok") throw new Error("expected ok");
    expectValidState(res.state);
    const finished = res.state.currentRound?.state;
    expect(finished?.phase).toBe("finished");
    expect(finished?.scores).toEqual({ p1: 0, p2: 0, p3: 0 });
    expect(finished).toMatchObject({ outcome: "skipped", reason: "prompt_timeout" });
    expect(finished).not.toHaveProperty("originalPrompt");
    expect(finished).not.toHaveProperty("imageUrl");
  });

  it("skips a stalled generation and rejects late success and failure", () => {
    const round = makeRoundState({ phase: "generating", originalPrompt: "secret" });
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const result = new PhaseTimeout(round.id, "generating").apply(state);
    if (result.kind !== "ok") throw result.error;
    expectValidState(result.state);
    expect(result.state.currentRound?.state).toMatchObject({
      phase: "finished",
      outcome: "skipped",
      reason: "image_timeout",
      originalPrompt: "secret",
      scores: { p1: 0, p2: 0, p3: 0 },
    });
    for (const url of ["https://late", null])
      expect(new SetRoundImage(round.id, url).apply(result.state).kind).toBe("rejected");
  });
  it("scores existing votes on voting timeout", () => {
    const round = {
      ...makeRoundState(),
      phase: "voting" as const,
      originalPrompt: "answer",
      imageUrl: "https://example.com/img",
      decoys: [
        { author: "p3", text: "Zulu" },
        { author: "p2", text: "Beta" },
      ],
      votes: { p2: 0 },
    };
    const state = makeGameState({ currentRound: { id: round.id, state: round } });
    const cmd = new PhaseTimeout(round.id, "voting");

    const res = cmd.apply(state);
    if (res.kind !== "ok") throw new Error("expected ok");
    expectValidState(res.state);
    const finished = res.state.currentRound?.state;
    expect(finished?.phase).toBe("finished");
    expect(finished?.scores).toEqual({ p1: 3, p2: 3, p3: 0 });
  });
});

type TestRound =
  | { phase: "prompt" }
  | { phase: "generating"; originalPrompt: string }
  | {
      phase: "guessing";
      originalPrompt: string;
      imageUrl: string;
      decoys?: RoundState["decoys"];
    }
  | {
      phase: "voting";
      originalPrompt: string;
      imageUrl: string;
      decoys: RoundState["decoys"];
      votes: RoundState["votes"];
    };
function makeRoundState(
  overrides: TestRound & { players?: readonly string[] } = { phase: "prompt" },
): Exclude<RoundState, { phase: "finished" | "failed" }> {
  return {
    id: "round-1",
    players: ["p1", "p2", "p3"],
    activePlayer: "p1",
    startedAt: 1,
    decoys: [] as const,
    matches: {},
    votes: {},
    ...overrides,
  };
}

function makeGameState(overrides: Partial<GameState> = {}): GameState {
  const base: GameState = {
    id: "game-1",
    players: Object.fromEntries(["p1", "p2", "p3"].map((id) => [id, { id, name: id }])),
    lobby: {
      host: "p1",
      players: ["p1", "p2", "p3"],
      config: createGameConfig(),
    },
  };

  return { ...base, ...overrides };
}

function expectValidState(state: GameState): void {
  expect(() => assertValidGameState(state)).not.toThrow();
}

describe("round rules", () => {
  function guessing(players = ["p1", "p2", "p3", "p4"]): RoundState {
    return makeRoundState({
      players,
      phase: "guessing",
      imageUrl: "https://example.org/image",
      originalPrompt: "Real!",
    });
  }
  function game(round: RoundState): GameState {
    return makeGameState({ currentRound: { id: round.id, state: round } });
  }
  function apply(
    round: RoundState,
    command: SubmitDecoy | SubmitVote | PhaseTimeout,
  ): RoundState {
    const result = command.apply(game(round));
    if (result.kind !== "ok") throw result.error;
    expectValidState(result.state);
    if (!result.state.currentRound) throw new Error("Round missing");
    return result.state.currentRound.state;
  }
  function submit(round: RoundState, id: string, text: string): RoundState {
    return apply(round, new SubmitDecoy(round.id, id, text));
  }
  function expire(round: RoundState): RoundState {
    return apply(
      round,
      new PhaseTimeout(round.id, round.phase === "voting" ? "voting" : "guessing"),
    );
  }
  it("uses full case folding, canonical composition, punctuation removal and whitespace", () => {
    expect(comparisonKey("  Straße—CAFÉ,\t  ς！")).toBe(
      comparisonKey("STRASSEcafe\u0301 σ"),
    );
    expect(comparisonKey("well-known")).toBe("wellknown");
    expect(comparisonKey("A CAT,  wearing a hat!")).toBe("a cat wearing a hat");
    expect(comparisonKey("a+b")).toBe("a+b");
    const round = guessing();
    expect(new SubmitDecoy(round.id, "p2", "… !").apply(game(round)).kind).toBe(
      "rejected",
    );
    expect(
      new SubmitPrompt(round.id, "p1", "… !").apply(game(makeRoundState())).kind,
    ).toBe("rejected");
  });
  it("assigns indices by normalized key independently of acceptance order", () => {
    const first = submit(submit(guessing(), "p3", "Zebra"), "p2", "!apple");
    const second = submit(submit(guessing(), "p2", "!apple"), "p3", "Zebra");
    const voting = expire(first);
    expect(ballot(voting)).toEqual(ballot(expire(second)));
    expect(ballot(voting).map((entry) => entry.text)).toEqual([
      "!apple",
      "Real!",
      "Zebra",
    ]);
    for (const index of [-1, 0.5, 3]) {
      expect(new SubmitVote(voting.id, "p4", index).apply(game(voting)).kind).toBe(
        "rejected",
      );
    }
    expect(apply(voting, new SubmitVote(voting.id, "p4", 1)).votes).toEqual({ p4: 1 });
  });
  it("keeps first spelling and one credit through delayed retries and timeout", () => {
    const match = submit(guessing(), "p2", "real");
    expect(submit(match, "p2", "real")).toBe(match);
    const first = submit(match, "p3", "Fake!");
    const shared = submit(first, "p2", "fake");
    if (shared.phase !== "guessing") throw new Error("Expected guessing phase");
    expect(shared.decoys).toEqual([
      { author: "p3", text: "Fake!" },
      { author: "p2", text: "fake" },
    ]);
    for (const author of ["p3", "p1", "unknown"]) {
      expect(() =>
        assertValidGameState(
          game({ ...shared, decoys: [...shared.decoys, { author, text: "bad" }] }),
        ),
      ).toThrow(/decoy author/);
    }
    expect(submit(shared, "p2", "real")).toBe(shared);
    expect(submit(shared, "p2", "fake")).toBe(shared);
    expect(new SubmitDecoy(shared.id, "p2", "different").apply(game(shared)).kind).toBe(
      "rejected",
    );
    expect(expire(shared)).toMatchObject({
      phase: "finished",
      votes: {},
      scores: { p1: 3, p2: 4, p3: 1, p4: 0 },
    });
    const voting = submit(shared, "p4", "other");
    const index = ballot(voting).findIndex((entry) => entry.text === "Fake!");
    expect(ballot(voting)[index]?.authors).toEqual(["p3", "p2"]);
    for (const id of ["p2", "p3"])
      expect(new SubmitVote(voting.id, id, index).apply(game(voting)).kind).toBe(
        "rejected",
      );
  });
  it("skips voting for no decoys and preserves matches without a replacement", () => {
    expect(expire(guessing())).toMatchObject({
      phase: "finished",
      scores: { p1: 3, p2: 0, p3: 0, p4: 0 },
    });
    expect(expire(submit(guessing(), "p2", "real")).scores).toEqual({
      p1: 3,
      p2: 3,
      p3: 0,
      p4: 0,
    });
    const shared = ["p2", "p3", "p4"].reduce(
      (r, id) => submit(r, id, "same"),
      guessing(),
    );
    expect(shared).toMatchObject({
      phase: "finished",
      scores: { p1: 3, p2: 1, p3: 1, p4: 1 },
    });
  });
  it.each([0, 1, 3])(
    "prioritizes independent unanimity with %i replacements",
    (count) => {
      const ids = ["p2", "p3", "p4"];
      const matches = ids.reduce((r, id) => submit(r, id, "Real"), guessing());
      const round = ids.slice(0, count).reduce((r, id) => submit(r, id, id), matches);
      const result = count === 3 ? round : expire(round);
      expect(result).toMatchObject({
        phase: "finished",
        votes: {},
        scores: { p1: 0, p2: 2, p3: 2, p4: 2 },
      });
    },
  );
  it.each([1, 3])(
    "rounds up %i shared votes for each author even without voting",
    (count) => {
      const round = guessing(["p1", "p2", "p3", "p4", "p5", "p6"]);
      const matched = submit(round, "p2", "real");
      const voting = expire(
        submit(submit(submit(matched, "p3", "One"), "p2", "ONE"), "p4", "two"),
      );
      const index = ballot(voting).findIndex((entry) => entry.text === "One");
      const voted = ["p4", "p5", "p6"]
        .slice(0, count)
        .reduce((r, id) => apply(r, new SubmitVote(r.id, id, index)), voting);
      const bonus = count === 3 ? 2 : 1;
      expect(expire(voted).scores).toEqual({
        p1: 3,
        p2: 3 + bonus,
        p3: bonus,
        p4: 0,
        p5: 0,
        p6: 0,
      });
    },
  );
  it.each([
    [{ p2: 0, p3: 0 }, [0, 2, 2]],
    [{ p2: 2, p3: 1 }, [0, 3, 3]],
    [{ p2: 2 }, [3, 0, 1]],
    [{ p3: 0 }, [3, 0, 3]],
    [{}, [3, 0, 0]],
  ] as const)("scores the full roster for %j", (votes, scores) => {
    const round = makeRoundState({
      phase: "voting",
      imageUrl: "https://example.org/i",
      originalPrompt: "answer",
      decoys: [
        { author: "p3", text: "Zulu" },
        { author: "p2", text: "Beta" },
      ],
      votes,
    });
    expect(Object.values(expire(round).scores ?? {})).toEqual(scores);
  });
});
