import { CommandError } from "../errors.js";
import type { CommandResult, GameCommand, GameState, Player } from "../types.js";

export class JoinLobby implements GameCommand {
  readonly type = "JoinLobby";

  constructor(private readonly player: Player) {}

  apply(state: GameState): CommandResult {
    if (!this.player.id) {
      return { kind: "rejected", error: new CommandError("playerId is required") };
    }

    const players = state.lobby.players;
    if (players.includes(this.player.id)) {
      return { kind: "ok", state };
    }

    if (state.lobby.practice) {
      return {
        kind: "rejected",
        error: new CommandError("Solo practice has a fixed roster"),
      };
    }
    if (players.some((id) => state.players[id]?.name === this.player.name)) {
      return { kind: "rejected", error: new CommandError("Display name already in use") };
    }
    const nextState: GameState = {
      ...state,
      players: { ...state.players, [this.player.id]: this.player },
      lobby: {
        ...state.lobby,
        players: [...players, this.player.id],
      },
    };

    return { kind: "ok", state: nextState };
  }
}
