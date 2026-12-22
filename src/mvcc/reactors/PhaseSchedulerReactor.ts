import type { GameStateChange } from "../GameStore.js";
import type { GameReactor, GameReactorContext } from "../reactors.js";

export class PhaseSchedulerReactor implements GameReactor {
  async handle(
    change: GameStateChange,
    ctx: GameReactorContext,
    _resultKind: "ok" | "failedRound",
  ): Promise<void> {
    const before = change.before.currentRound?.state;
    const after = change.after.currentRound?.state;

    if (!after || after.phase === "finished" || after.phase === "failed") return;
    if (before?.id === after.id && before.phase === after.phase) return;

    const config = change.after.lobby.config;
    await ctx.scheduler.scheduleTimeout(
      after.id,
      after.phase,
      config[`${after.phase}DurationMs`],
      change.after.id,
    );
  }
}
