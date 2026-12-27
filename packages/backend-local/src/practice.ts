import { CommandError } from "@prompt-guesser/core/mvcc/errors.js";
import type { GameStateChange } from "@prompt-guesser/core/mvcc/GameStore.js";
import type {
  GameReactor,
  GameReactorContext,
} from "@prompt-guesser/core/mvcc/reactors.js";
import { ballot, comparisonKey, matched } from "@prompt-guesser/core/mvcc/rules.js";
import type { GameCommand } from "@prompt-guesser/core/mvcc/types.js";

import {
  ImageGenerationReactor,
  SubmitDecoy,
  SubmitPrompt,
  SubmitVote,
  type ImageGenerator,
  type Player,
} from "./core.js";

// The frontend renders the bundled illustration for this generator.
export const sampleGenerator: ImageGenerator = {
  async generate(): Promise<string> {
    return "https://dummyimage.com/1024x1024/1f2937/ffffff&text=placeholder";
  },
};

export function practiceBots(host: Player): readonly Player[] {
  return ["Pip", "Sage", "Kit", "Rory"]
    .map((name) => ({ id: "bot-" + name, name: name + " (bot)" }))
    .filter((bot) => bot.name !== host.name)
    .slice(0, 3);
}

// Originals and decoys come from the same pool so their style gives nothing away.
const prompts = [
  "A lone sailboat on a turquoise lake beneath a pink moon",
  "A paper boat drifting between violet mountains at sunset",
  "A retro travel poster of a mountain lake with a white sailboat",
  "A tiny sailboat crossing the reflection of a giant rose moon",
  "A pastel alpine sunset in geometric cut paper",
  "Two cream sails on still blue water, a peach sun behind the peaks",
  "A minimalist pink and purple seascape with a single yacht",
  "A moonlit voyage through a fjord in the style of a screen print",
];

function pick<T>(choices: readonly T[]): T {
  const choice = choices[Math.floor(Math.random() * choices.length)];
  if (choice === undefined) throw new Error("No practice choices available");
  return choice;
}

// Practice replaces the external generator and uses the usual round commands.
// Phase changes are committed before delayed actions run, including after refresh.
export class LocalRoundReactor implements GameReactor {
  private readonly regular: ImageGenerationReactor;
  private readonly sample = new ImageGenerationReactor(sampleGenerator);
  constructor(generator: ImageGenerator) {
    this.regular = new ImageGenerationReactor(generator);
  }
  async handle(
    change: GameStateChange,
    ctx: GameReactorContext,
    kind: "ok" | "failedRound",
  ): Promise<void> {
    const { after, before } = change;
    if (!after.lobby.practice) return this.regular.handle(change, ctx, kind);
    const round = after.currentRound?.state;
    const previous = before.currentRound?.state;
    if (!round || (previous?.id === round.id && previous.phase === round.phase)) return;
    if (round.phase === "generating") return this.sample.handle(change, ctx, kind);

    function schedule(command: GameCommand, position = 0): void {
      setTimeout(
        () => {
          void ctx.service.run(after.id, command).catch((error: unknown) => {
            // A timeout or a newer round may have won the race.
            if (!(error instanceof CommandError))
              ctx.logger.error("Practice action failed", { error });
          });
        },
        1500 + position * 750,
      );
    }

    const bots = round.players.filter((id) => id !== after.lobby.host);
    if (round.phase === "prompt" && bots.includes(round.activePlayer)) {
      schedule(new SubmitPrompt(round.id, round.activePlayer, pick(prompts)));
    }
    const guessers = bots.filter((id) => id !== round.activePlayer);
    if (round.phase === "guessing") {
      const original = comparisonKey(round.originalPrompt);
      let available = prompts.filter((text) => comparisonKey(text) !== original);
      for (const [position, id] of guessers.entries()) {
        const text = pick(available);
        available = available.filter((candidate) => candidate !== text);
        schedule(new SubmitDecoy(round.id, id, text), position);
      }
    }
    if (round.phase === "voting") {
      const options = ballot(round).map((option, index) => ({ ...option, index }));
      for (const [position, id] of guessers.entries()) {
        if (matched(round, id)) continue;
        const choice = pick(options.filter((option) => !option.authors.includes(id)));
        schedule(new SubmitVote(round.id, id, choice.index), position);
      }
    }
  }
}
