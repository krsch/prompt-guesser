import type { GameConfig } from "../domain/GameConfig.js";
import type { ImageFailure } from "../domain/ports/ImageGenerator.js";
import type { CommandError, StateFailureError } from "./errors.js";

export type GameId = string;
export type RoundId = string;
export type PlayerId = string;
export type TimePoint = number;

export interface LobbyState {
  readonly host: PlayerId;
  readonly players: readonly PlayerId[];
  readonly config: GameConfig;
}

export interface Decoy {
  readonly author: PlayerId;
  readonly text: string;
}

interface RoundBase {
  readonly id: RoundId;
  readonly players: readonly PlayerId[];
  readonly activePlayer: PlayerId;
  readonly startedAt: TimePoint;
  readonly matches: Record<PlayerId, string>;
  readonly decoys: readonly Decoy[];
  readonly votes: Record<PlayerId, number>;
}

interface BeforeImage extends RoundBase {
  readonly imageUrl?: never;
  readonly decoys: readonly [];
  readonly matches: Record<PlayerId, never>;
  readonly votes: Record<PlayerId, never>;
}

export interface PromptRound extends BeforeImage {
  readonly phase: "prompt";
  readonly originalPrompt?: never;
  readonly scores?: never;
}

export interface GeneratingRound extends BeforeImage {
  readonly phase: "generating";
  readonly generationStartedAt?: number;
  readonly originalPrompt: string;
  readonly scores?: never;
}

interface IllustratedRound extends RoundBase {
  readonly originalPrompt: string;
  readonly imageUrl: string;
}

export interface GuessingRound extends IllustratedRound {
  readonly phase: "guessing";
  readonly votes: Record<PlayerId, never>;
  readonly scores?: never;
}

export interface VotingRound extends IllustratedRound {
  readonly phase: "voting";
  readonly scores?: never;
}

export interface ScoredRound extends IllustratedRound {
  readonly phase: "finished";
  readonly outcome: "scored";
  readonly scores: Record<PlayerId, number>;
}

export type SkippedRound = BeforeImage & {
  readonly phase: "finished";
  readonly outcome: "skipped";
  readonly scores: Record<PlayerId, number>;
} & (
    | { readonly reason: "prompt_timeout"; readonly originalPrompt?: never }
    | {
        readonly reason: ImageFailure;
        readonly originalPrompt: string;
      }
  );

export interface FailedRound extends RoundBase {
  readonly phase: "failed";
  readonly originalPrompt?: string;
  readonly imageUrl?: string;
  readonly scores?: Record<PlayerId, number>;
}

export type FinishedRound = ScoredRound | SkippedRound;
export type RoundState =
  | PromptRound
  | GeneratingRound
  | GuessingRound
  | VotingRound
  | FinishedRound
  | FailedRound;
export type RoundPhase = RoundState["phase"];

export interface Player {
  readonly bot?: true;
  readonly id: PlayerId;
  readonly name: string;
}

export interface GameState {
  readonly players: Readonly<Record<PlayerId, Player>>;
  readonly id: GameId;
  readonly lobby: LobbyState;
  readonly currentRound?: {
    readonly id: RoundId;
    readonly state: RoundState;
  };
}

export type CommandResult =
  | { readonly kind: "ok"; readonly state: GameState }
  | { readonly kind: "rejected"; readonly error: CommandError }
  | {
      readonly kind: "failedRound";
      readonly state: GameState;
      readonly error: StateFailureError;
    };

export interface GameCommand {
  readonly type: string;
  apply(state: GameState): CommandResult;
}
