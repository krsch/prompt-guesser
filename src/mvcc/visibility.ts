import { ballot, matched, type Option } from "./rules.js";
import type { GameState, PlayerId, RoundState } from "./types.js";

export interface VisibleRoundState {
  readonly id: RoundState["id"];
  readonly players: RoundState["players"];
  readonly activePlayer: RoundState["activePlayer"];
  readonly phase: RoundState["phase"];
  readonly imageUrl?: RoundState["imageUrl"];
  readonly ballot?: readonly { readonly index: number; readonly text: string }[];
  readonly options?: readonly Option[];
  readonly matches?: RoundState["matches"];
  readonly prompts?: Record<PlayerId, string>;
  readonly votes?: RoundState["votes"];
  readonly scores?: RoundState["scores"];
}

export interface VisibleGameState {
  readonly players: GameState["players"];
  readonly id: GameState["id"];
  readonly lobby: GameState["lobby"];
  readonly currentRound?: {
    readonly id: string;
    readonly state: VisibleRoundState;
  };
}

export function projectVisibleState(state: GameState): VisibleGameState {
  const base: VisibleGameState = {
    id: state.id,
    lobby: state.lobby,
    players: state.players,
  };

  if (!state.currentRound) return base;

  return {
    ...base,
    currentRound: {
      id: state.currentRound.id,
      state: projectVisibleRound(state.currentRound.state),
    },
  };
}

function projectVisibleRound(round: RoundState): VisibleRoundState {
  const { id, players, activePlayer, phase, imageUrl, scores } = round;

  const base = { id, players, activePlayer, phase, imageUrl };
  if (phase === "finished")
    return {
      ...base,
      prompts: Object.fromEntries([
        ...round.decoys.map(({ author, text }) => [author, text]),
        ...(round.originalPrompt === undefined
          ? []
          : [[activePlayer, round.originalPrompt]]),
      ]),
      matches: round.matches,
      votes: round.votes,
      scores,
      options: ballot(round),
    };
  if (phase === "voting")
    return { ...base, ballot: ballot(round).map(({ text }, index) => ({ text, index })) };
  return base;
}

export function privateRound(
  round: RoundState,
  id: PlayerId,
): {
  readonly prompt: string | null;
  readonly match: string | null;
  readonly matched: boolean;
  readonly vote: number | null;
} {
  return {
    prompt:
      (id === round.activePlayer
        ? round.originalPrompt
        : round.decoys.find((d) => d.author === id)?.text) ?? null,
    match: round.matches[id] ?? null,
    matched: matched(round, id),
    vote: round.votes[id] ?? null,
  };
}
