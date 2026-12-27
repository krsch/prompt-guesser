import { randomUUID } from "node:crypto";

import { CommandError } from "@prompt-guesser/core/mvcc/errors.js";
import type { GameStateChange } from "@prompt-guesser/core/mvcc/GameStore.js";
import type {
  GameReactor,
  GameReactorContext,
} from "@prompt-guesser/core/mvcc/reactors.js";
import { ballot, comparisonKey, matched } from "@prompt-guesser/core/mvcc/rules.js";
import type { CommandResult, GameCommand } from "@prompt-guesser/core/mvcc/types.js";

import {
  JoinLobby,
  SubmitDecoy,
  SubmitPrompt,
  SubmitVote,
  type GameState,
  type Player,
} from "./core.js";
import { pick, relevance, scenes } from "./samples.js";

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
  constructor(
    private readonly missRate = 0,
    private readonly random: () => number = Math.random,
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
      const scene = pick(
        scenes.filter((candidate) => candidate.url !== previous?.imageUrl),
        this.random,
      );
      schedule(
        new SubmitPrompt(
          round.id,
          round.activePlayer,
          pick<string>(scene.prompts, this.random),
        ),
        4000,
        9500,
      );
    }
    if (round.phase !== "guessing" && round.phase !== "voting") return;
    const scene = scenes.find((candidate) => candidate.url === round.imageUrl);
    const guessers = bots.filter((id) => id !== round.activePlayer);
    if (round.phase === "guessing") {
      // Independent draws allow duplicate decoys and exact matches. Only the
      // matching player gets a second turn, just like the human submission form.
      for (const id of guessers) {
        const justMatched = matched(round, id) && previous && !matched(previous, id);
        if (!entered && !justMatched) continue;
        const pool: readonly string[] =
          scene?.prompts ?? pick(scenes, this.random).prompts;
        const ownMatch = round.matches[id];
        const candidates = ownMatch
          ? pool.filter((text) => comparisonKey(text) !== comparisonKey(ownMatch))
          : pool;
        schedule(
          new SubmitDecoy(round.id, id, pick(candidates, this.random)),
          4500,
          14000,
        );
      }
    }
    if (round.phase === "voting" && entered) {
      const options = ballot(round).map((option, index) => ({ ...option, index }));
      for (const id of guessers) {
        if (matched(round, id)) continue;
        const choices = options.filter((option) => !option.authors.includes(id));
        // Favor recognizable subjects with some variation. Never inspect which
        // option belongs to the giver.
        const weighted = choices.flatMap((choice) =>
          Array.from(
            { length: 1 + relevance(choice.text, scene?.keywords ?? []) },
            () => choice.index,
          ),
        );
        schedule(new SubmitVote(round.id, id, pick(weighted, this.random)), 3000, 9500);
      }
    }
  }
}
