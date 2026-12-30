import { randomUUID } from "node:crypto";

import { CommandError } from "@prompt-guesser/core/mvcc/errors.js";
import type { GameStateChange } from "@prompt-guesser/core/mvcc/GameStore.js";
import type {
  GameReactor,
  GameReactorContext,
} from "@prompt-guesser/core/mvcc/reactors.js";
import { ballot, matched } from "@prompt-guesser/core/mvcc/rules.js";
import type { CommandResult, GameCommand } from "@prompt-guesser/core/mvcc/types.js";

import {
  strategyFromCaptions,
  CaptionStrategy,
  type BotStrategy,
} from "./botStrategy.js";
import {
  JoinLobby,
  SubmitDecoy,
  SubmitPrompt,
  SubmitVote,
  type GameState,
  type OpenRouterBilling,
  type Player,
} from "./core.js";

export function newBot(players: readonly Player[]): Player {
  const names = ["Pip", "Sage", "Kit", "Rory", "Jun", "Nova", "Fern"];
  const name = names.find(
    (candidate) => !players.some((player) => player.name === candidate),
  );
  if (!name) throw new Error("No available bot name");
  return { id: randomUUID(), name, bot: true };
}

export class AddBot implements GameCommand {
  readonly type = "AddBot";
  constructor(private readonly actor: string) {}
  apply(state: GameState): CommandResult {
    const { lobby, currentRound } = state;
    if (lobby.host !== this.actor)
      return { kind: "rejected", error: new CommandError("Only the host can add bots") };
    if (currentRound && !["finished", "failed"].includes(currentRound.state.phase))
      return { kind: "rejected", error: new CommandError("Add bots between rounds") };
    if (lobby.players.length >= 6)
      return { kind: "rejected", error: new CommandError("No more bot seats") };
    return new JoinLobby(
      newBot(
        lobby.players
          .map((id) => state.players[id])
          .filter((player): player is Player => !!player),
      ),
    ).apply(state);
  }
}

// These players never need a guest cookie. The service still validates every action.
export class BotReactor implements GameReactor {
  private readonly strategies = new Map<string, Promise<BotStrategy>>();
  constructor(
    private readonly missRate = 0,
    private readonly random: () => number = Math.random,
    private readonly strategy: BotStrategy = new CaptionStrategy(random),
    private readonly describe?: (
      host: string,
      image: string,
      billing: OpenRouterBilling,
    ) => Promise<readonly string[]>,
  ) {
    if (!(missRate >= 0 && missRate <= 1))
      throw new Error("BOT_MISS_RATE must be between 0 and 1");
  }

  async handle(
    { before, after }: GameStateChange,
    ctx: GameReactorContext,
  ): Promise<void> {
    const round = after.currentRound?.state;
    const previous = before.currentRound?.state;
    if (
      previous &&
      (previous.id !== round?.id ||
        round.phase === "finished" ||
        round.phase === "failed")
    ) {
      // eslint-disable-next-line functional/immutable-data -- discard completed round captions
      this.strategies.delete(after.id);
    }
    if (!round) return;
    const bots = round.players.filter((id) => after.players[id]?.bot);
    if (!bots.length) return;
    const entered = previous?.id !== round.id || previous.phase !== round.phase;
    const schedule = (command: GameCommand, min: number, max: number): void => {
      if (this.random() < this.missRate) return;
      setTimeout(
        () => {
          void ctx.service.run(after.id, command).catch((error: unknown) => {
            // A timeout or a newer round can invalidate a scheduled action.
            if (!(error instanceof CommandError))
              ctx.logger.error("Bot action failed", { error });
          });
        },
        min + this.random() * (max - min),
      );
    };
    if (round.phase === "prompt" && entered && bots.includes(round.activePlayer)) {
      schedule(
        new SubmitPrompt(
          round.id,
          round.activePlayer,
          this.strategy.prompt(previous?.imageUrl),
        ),
        4000,
        9500,
      );
    }
    if (round.phase !== "guessing" && round.phase !== "voting") return;

    const guessers = bots.filter((id) => id !== round.activePlayer);
    if (
      entered &&
      round.phase === "guessing" &&
      guessers.length &&
      after.lobby.config.botVision &&
      this.describe &&
      !round.imageUrl.startsWith("/samples/")
    ) {
      // Share one request across bots, match retries and voting. Never block a game transition.
      const strategy = this.describe(
        after.lobby.host,
        round.imageUrl,
        after.lobby.config.openRouterBilling,
      )
        .then((captions) => strategyFromCaptions(captions, this.random))
        .catch(() => this.strategy);
      // eslint-disable-next-line functional/immutable-data -- one pending strategy per round
      this.strategies.set(after.id, strategy);
    }
    const pending = this.strategies.get(after.id);
    const decide = (play: (strategy: BotStrategy) => void): void => {
      if (!pending) play(this.strategy);
      else
        void pending
          .then((strategy) => {
            if (this.strategies.get(after.id) === pending) play(strategy);
          })
          .catch(() => ctx.logger.error("Bot decision failed"));
    };
    if (round.phase === "guessing") {
      // Independent draws allow duplicate decoys and exact matches. Only the
      // matching player gets a second turn, just like the human submission form.
      for (const id of guessers) {
        const justMatched = matched(round, id) && previous && !matched(previous, id);
        if (!entered && !justMatched) continue;
        decide((strategy) =>
          schedule(
            new SubmitDecoy(
              round.id,
              id,
              strategy.decoy(round.imageUrl, round.matches[id]),
            ),
            4500,
            14000,
          ),
        );
      }
    }
    if (round.phase === "voting" && entered) {
      const options = ballot(round).map((option, index) => ({ ...option, index }));
      for (const id of guessers) {
        if (matched(round, id)) continue;
        const choices = options
          .filter((option) => !option.authors.includes(id))
          .map(({ text, index }) => ({ text, index }));
        decide((strategy) =>
          schedule(
            new SubmitVote(round.id, id, strategy.vote(round.imageUrl, choices)),
            3000,
            9500,
          ),
        );
      }
    }
  }
}
