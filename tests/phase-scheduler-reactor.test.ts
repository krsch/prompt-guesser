import { describe, expect, it, vi } from "vitest";

import { createGameConfig } from "../src/domain/GameConfig.js";
import { PhaseSchedulerReactor } from "../src/mvcc/reactors/PhaseSchedulerReactor.js";
import type { GameReactorContext } from "../src/mvcc/reactors.js";
import type { GameState, RoundState } from "../src/mvcc/types.js";

describe("PhaseSchedulerReactor", () => {
  it("schedules prompt timeout only when entering prompt for a round", async () => {
    const reactor = new PhaseSchedulerReactor();
    const scheduler = { scheduleTimeout: vi.fn(async () => {}) };
    const ctx = makeCtx({ scheduler });

    const before = makeGameState({
      roundId: "round-1",
      phase: "prompt",
    });
    const afterSameRound = makeGameState({
      roundId: "round-1",
      phase: "prompt",
    });

    await reactor.handle({ before, after: afterSameRound }, ctx, "ok");
    expect(scheduler.scheduleTimeout).not.toHaveBeenCalled();

    const afterNewRound = makeGameState({
      roundId: "round-2",
      phase: "prompt",
    });

    await reactor.handle({ before, after: afterNewRound }, ctx, "ok");
    expect(scheduler.scheduleTimeout).toHaveBeenCalledWith(
      "round-2",
      "prompt",
      afterNewRound.lobby.config.promptDurationMs,
      afterNewRound.id,
    );
  });

  it("schedules generation, guessing and voting when phase advances", async () => {
    const reactor = new PhaseSchedulerReactor();
    const scheduler = { scheduleTimeout: vi.fn(async () => {}) };
    const ctx = makeCtx({ scheduler });

    const before = makeGameState({ roundId: "round-1", phase: "prompt" });
    const generating = makeGameState({ roundId: "round-1", phase: "generating" });
    await reactor.handle({ before, after: generating }, ctx, "ok");
    await reactor.handle({ before: generating, after: generating }, ctx, "ok");
    expect(scheduler.scheduleTimeout).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      "generating",
      4000,
      generating.id,
    );
    const afterGuessing = makeGameState({ roundId: "round-1", phase: "guessing" });
    await reactor.handle({ before: generating, after: afterGuessing }, ctx, "ok");
    expect(scheduler.scheduleTimeout).toHaveBeenCalledWith(
      "round-1",
      "guessing",
      afterGuessing.lobby.config.guessingDurationMs,
      afterGuessing.id,
    );

    const afterVoting = makeGameState({ roundId: "round-1", phase: "voting" });
    await reactor.handle({ before: afterGuessing, after: afterVoting }, ctx, "ok");
    expect(scheduler.scheduleTimeout).toHaveBeenCalledWith(
      "round-1",
      "voting",
      afterVoting.lobby.config.votingDurationMs,
      afterVoting.id,
    );
  });

  it("no-ops when phase does not change", async () => {
    const reactor = new PhaseSchedulerReactor();
    const scheduler = { scheduleTimeout: vi.fn(async () => {}) };
    const ctx = makeCtx({ scheduler });

    const before = makeGameState({ roundId: "round-1", phase: "voting" });
    const after = makeGameState({ roundId: "round-1", phase: "voting" });

    await reactor.handle({ before, after }, ctx, "ok");
    expect(scheduler.scheduleTimeout).not.toHaveBeenCalled();
  });
});

function makeCtx(overrides: Partial<GameReactorContext>): GameReactorContext {
  return {
    bus: { publish: vi.fn(async () => {}) },
    scheduler: { scheduleTimeout: vi.fn(async () => {}) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    service: { run: vi.fn(async () => {}) },
    ...overrides,
  };
}

function makeGameState({
  roundId,
  phase,
}: {
  roundId: string;
  phase: Exclude<RoundState["phase"], "failed" | "finished">;
}): GameState {
  const config = createGameConfig({
    promptDurationMs: 1_000,
    generatingDurationMs: 4000,
    guessingDurationMs: 2_000,
    votingDurationMs: 3_000,
  });

  return {
    id: "game-1",
    players: Object.fromEntries(["p1", "p2", "p3"].map((id) => [id, { id, name: id }])),
    lobby: { host: "p1", players: ["p1"], config },
    currentRound: {
      id: roundId,
      state: {
        id: roundId,
        players: ["p1", "p2"],
        activePlayer: "p1",
        ...(phase === "prompt"
          ? { phase }
          : phase === "generating"
            ? { phase, originalPrompt: "prompt" }
            : { phase, originalPrompt: "prompt", imageUrl: "https://img" }),
        startedAt: 1,
        decoys: [] as const,
        matches: {},
        votes: {},
      },
    },
  };
}
