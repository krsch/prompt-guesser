import { describe, expect, it, vi } from "vitest";

import { createGameConfig } from "../src/domain/GameConfig.js";
import {
  ImageGenerationError,
  type ImageGenerator,
} from "../src/domain/ports/ImageGenerator.js";
import { SetRoundImage } from "../src/mvcc/commands/SetRoundImage.js";
import { ImageGenerationReactor } from "../src/mvcc/reactors/ImageGenerationReactor.js";
import type { GameReactorContext } from "../src/mvcc/reactors.js";
import type { GameState, RoundState } from "../src/mvcc/types.js";
import { projectVisibleState } from "../src/mvcc/visibility.js";

describe("ImageGenerationReactor", () => {
  it("generates an image only when a prompt is newly added and no image exists", async () => {
    const imageGenerator = makeGenerator();
    const reactor = new ImageGenerationReactor(imageGenerator);

    const before = makeGameState({ originalPrompt: undefined, imageUrl: undefined });
    const after = makeGameState({ originalPrompt: "prompt", imageUrl: undefined });

    const ctx = makeCtx();

    await reactor.handle({ before, after }, ctx, "ok");

    expect(imageGenerator.generate).toHaveBeenCalledWith("prompt", {
      host: "p2",
      openRouterBilling: "personal",
      config: { provider: "openrouter", model: "test/fast" },
    });
    expect(ctx.service.run).toHaveBeenCalledWith("game-1", expect.any(SetRoundImage));
  });

  it("skips when image already exists", async () => {
    const imageGenerator = makeGenerator();
    const reactor = new ImageGenerationReactor(imageGenerator);

    const before = makeGameState({ originalPrompt: "prompt", imageUrl: "existing" });
    const after = makeGameState({ originalPrompt: "prompt", imageUrl: "existing" });
    const ctx = makeCtx();

    await reactor.handle({ before, after }, ctx, "ok");

    expect(imageGenerator.generate).not.toHaveBeenCalled();
    expect(ctx.service.run).not.toHaveBeenCalled();
  });

  it("skips when prompt was already present before", async () => {
    const imageGenerator = makeGenerator();
    const reactor = new ImageGenerationReactor(imageGenerator);

    const before = makeGameState({ originalPrompt: "prompt", imageUrl: undefined });
    const after = makeGameState({ originalPrompt: "prompt", imageUrl: undefined });
    const ctx = makeCtx();

    await reactor.handle({ before, after }, ctx, "ok");

    expect(imageGenerator.generate).not.toHaveBeenCalled();
    expect(ctx.service.run).not.toHaveBeenCalled();
  });
});

function makeCtx(): GameReactorContext {
  return {
    bus: { publish: vi.fn(async () => {}) },
    scheduler: { scheduleTimeout: vi.fn(async () => {}) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    service: { run: vi.fn(async () => {}) },
  };
}

function makeGameState({
  originalPrompt,
  imageUrl,
}: {
  originalPrompt: string | undefined;
  imageUrl: string | undefined;
}): GameState {
  const config = createGameConfig({
    imageGeneration: { provider: "openrouter", model: "test/fast" },
  });
  const roundState: RoundState = {
    id: "round-1",
    players: ["p1", "p2"],
    activePlayer: "p1",

    startedAt: 1,
    decoys: [] as const,
    matches: {},

    votes: {},
    ...(originalPrompt === undefined
      ? { phase: "prompt" as const }
      : imageUrl === undefined
        ? { phase: "generating" as const, originalPrompt }
        : { phase: "guessing" as const, originalPrompt, imageUrl }),
  };

  return {
    id: "game-1",
    players: Object.fromEntries(["p1", "p2", "p3"].map((id) => [id, { id, name: id }])),
    lobby: { host: "p2", players: ["p1", "p2"], config },
    currentRound: {
      id: "round-1",
      state: roundState,
    },
  };
}

function makeGenerator(): ImageGenerator {
  return {
    generate: vi.fn(async (prompt: string): Promise<string> => `https://img/${prompt}`),
  };
}

it("records image failure as a skipped round with zero scores", async () => {
  const before = makeGameState({ originalPrompt: undefined, imageUrl: undefined });
  const after = makeGameState({ originalPrompt: "prompt", imageUrl: undefined });
  const ctx = makeCtx();
  const reactor = new ImageGenerationReactor({
    generate: async (): Promise<string> => {
      throw new Error("offline");
    },
  });
  await reactor.handle({ before, after }, ctx, "ok");
  expect(ctx.service.run).toHaveBeenCalledWith("game-1", expect.any(SetRoundImage));
  const command = vi.mocked(ctx.service.run).mock.calls[0]?.[1];
  expect(command?.apply(after)).toMatchObject({
    kind: "ok",
    state: {
      currentRound: {
        state: {
          phase: "finished",
          outcome: "skipped",
          reason: "image_failure",
          scores: { p1: 0, p2: 0 },
        },
      },
    },
  });
});

it("publishes only the safe reason after a provider error", async () => {
  const before = makeGameState({ originalPrompt: undefined, imageUrl: undefined });
  const after = makeGameState({ originalPrompt: "private prompt", imageUrl: undefined });
  const ctx = makeCtx();
  const reactor = new ImageGenerationReactor({
    generate: async (): Promise<string> => {
      throw new ImageGenerationError("image_credits", "sensitive provider body");
    },
  });
  await reactor.handle({ before, after }, ctx, "ok");
  const result = vi.mocked(ctx.service.run).mock.calls[0]?.[1].apply(after);
  if (result?.kind !== "ok") throw new Error("Missing image result");
  const visible = projectVisibleState(result.state);
  expect(visible.currentRound?.state.reason).toBe("image_credits");
  expect(JSON.stringify(visible)).not.toMatch(/private prompt|sensitive provider body/);
});
