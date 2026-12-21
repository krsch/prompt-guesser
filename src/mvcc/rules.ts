import { caseFold } from "unicode-case-folding";

import { StateFailureError } from "./errors.js";
import type { PlayerId, RoundState } from "./types.js";

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

export function mulberry32(seed: number) {
  return function mulberry32Generator(): number {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomPermutation(n: number, rng: () => number): readonly number[] {
  const permutation = Array.from({ length: n }, (_, index) => index);
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    [permutation[i], permutation[j]] = [permutation[j]!, permutation[i]!];
  }
  return permutation;
}

export function comparisonKey(text: string): string {
  return caseFold(text.normalize("NFC"))
    .replace(/\p{P}/gu, "")
    .replace(/[\s\p{White_Space}]+/gu, " ")
    .trim();
}

export function guessers(round: RoundState): readonly PlayerId[] {
  return round.players.filter((id) => id !== round.activePlayer);
}

export function matched(round: RoundState, id: PlayerId): boolean {
  return Object.prototype.hasOwnProperty.call(round.matches, id);
}

export interface Option {
  readonly text: string;
  readonly authors: readonly PlayerId[];
}

export function options(round: RoundState): readonly Option[] {
  const prompts = round.prompts;
  const groups = new Map<string, Option>();
  for (const id of [round.activePlayer, ...round.decoyOrder]) {
    const text = prompts[id];
    if (text === undefined) continue;
    const key = comparisonKey(text);
    const group = groups.get(key);
    // eslint-disable-next-line functional/immutable-data -- local grouping accumulator
    groups.set(key, {
      text: group?.text ?? text,
      authors: [...(group?.authors ?? []), id],
    });
  }
  return [...groups.values()];
}

export function generateShuffle(round: RoundState): readonly number[] {
  return randomPermutation(options(round).length, mulberry32(round.seed));
}

export function ballot(round: RoundState): readonly Option[] {
  const entries = options(round);
  return (round.shuffleOrder ?? []).map((index) => {
    const entry = entries[index];
    if (!entry) throw new StateFailureError("Invalid option index");
    return entry;
  });
}

export function assertValidRoundState(state: RoundState): void {
  const fail = (reason: string): never => {
    throw new StateFailureError(`Invalid round state: ${reason}`);
  };

  const ensureDefined = <T>(value: T | undefined, reason: string): T => {
    if (value === undefined) fail(reason);
    return value as T;
  };

  if (!Array.isArray(state.players) || state.players.length === 0)
    fail("invalid or missing players");
  if (new Set(state.players).size !== state.players.length) fail("duplicate player IDs");
  if (!state.players.includes(state.activePlayer))
    fail("active player not in player list");

  const validPhases: readonly RoundState["phase"][] = [
    "prompt",
    "guessing",
    "voting",
    "scoring",
    "finished",
    "failed",
  ];
  if (!validPhases.includes(state.phase)) fail(`invalid phase ${state.phase}`);
  if (!state.startedAt || state.startedAt <= 0) fail("missing or invalid start time");
  if (typeof state.seed !== "number" || !Number.isFinite(state.seed))
    fail("missing or invalid seed");

  if (state.phase === "failed") return;

  for (const key of ["prompts", "matches", "votes"] as const) {
    const map = state[key];
    if (!map || typeof map !== "object" || Array.isArray(map))
      fail("invalid or missing " + key);
  }
  if (!Array.isArray(state.decoyOrder)) fail("invalid or missing decoyOrder");
  const authors = new Set(state.decoyOrder);
  const submitted = guessers(state).filter((id) => typeof state.prompts[id] === "string");
  if (
    authors.size !== state.decoyOrder.length ||
    authors.size !== submitted.length ||
    submitted.some((id) => !authors.has(id))
  )
    fail("decoy order must contain each submitted decoy author exactly once");

  if (state.phase === "finished" || state.phase === "scoring") {
    const { votes } = state;
    const scores = ensureDefined(state.scores, "missing scores");

    for (const [pid, idx] of Object.entries(votes)) {
      if (!state.players.includes(pid as PlayerId))
        fail(`vote from unknown player ${pid}`);
      if (pid === state.activePlayer) fail("active player vote recorded");
      if (!Number.isInteger(idx) || idx < 0) fail(`invalid vote index from ${pid}`);
    }

    for (const pid of state.players) {
      const val = scores[pid];
      if (val === undefined) fail(`missing score entry for ${pid}`);
      if (typeof val !== "number") fail(`invalid score value for ${pid}`);
    }

    if (!state.shuffleOrder) {
      if (Object.keys(votes).length > 0)
        fail("shuffle order missing with recorded votes");
      return;
    }
  }

  if (state.phase === "voting") {
    const shuffleOrder = ensureDefined(state.shuffleOrder, "missing shuffle order");
    const sorted = [...shuffleOrder].sort((a, b) => a - b);
    const expected = Array.from({ length: options(state).length }, (_, i) => i);
    if (!arraysEqual(sorted, expected))
      fail("shuffle order is not a valid permutation of submitted prompts");
  }

  if (
    state.phase === "guessing" ||
    state.phase === "voting" ||
    state.phase === "scoring" ||
    state.phase === "finished"
  ) {
    const { prompts } = state;

    if (typeof prompts[state.activePlayer] !== "string")
      fail("missing real prompt from active player");
    if (!state.imageUrl || !/^https?:\/\//.test(state.imageUrl))
      fail("missing or invalid image URL");
    for (const [pid, prompt] of Object.entries(prompts)) {
      if (!state.players.includes(pid as PlayerId))
        fail(`prompt submitted by unknown player ${pid}`);
      if (typeof prompt !== "string") fail(`invalid prompt value from ${pid}`);
    }
  }

  if (state.phase === "prompt") {
    for (const pid of Object.keys(state.prompts)) {
      if (pid !== state.activePlayer) fail("unexpected decoy prompt in prompt phase");
    }
  }
}
