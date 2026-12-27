import { CommandError } from "../errors.js";
import type { CommandResult, GameCommand, GameState, PlayerId } from "../types.js";

export class KickLobbyPlayer implements GameCommand {
  readonly type = "KickLobbyPlayer";

  constructor(
    private readonly actor: PlayerId,
    private readonly playerId: PlayerId,
  ) {}

  apply(state: GameState): CommandResult {
    if (state.lobby.host !== this.actor)
      return {
        kind: "rejected",
        error: new CommandError("Only the host may perform this action"),
      };
    const { lobby } = state;
    if (state.lobby.practice) {
      return {
        kind: "rejected",
        error: new CommandError("Solo practice has a fixed roster"),
      };
    }
    if (!lobby.players.includes(this.playerId)) {
      return { kind: "ok", state };
    }

    if (lobby.host === this.playerId) {
      return { kind: "rejected", error: new CommandError("Cannot kick host") };
    }

    const remaining = lobby.players.filter((pid) => pid !== this.playerId);
    const nextState: GameState = {
      ...state,
      lobby: { ...lobby, players: remaining },
    };

    return { kind: "ok", state: nextState };
  }
}
