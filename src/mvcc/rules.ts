import { caseFold } from "unicode-case-folding";

import { imageFailures } from "../domain/ports/ImageGenerator.js";
import { StateFailureError } from "./errors.js";
import type { PlayerId, RoundState } from "./types.js";

export function validImageUrl(url: string): boolean {
  return (
    /^data:image\/(?:png|jpeg|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/.test(url) ||
    /^https?:\/\//.test(url) ||
    /^\/samples\/[a-z]+\.svg$/.test(url)
  );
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

export function ballot(round: RoundState): readonly Option[] {
  if (round.originalPrompt === undefined) return [];
  const groups = new Map<string, Option>();
  const original = { author: round.activePlayer, text: round.originalPrompt };
  for (const { author, text } of [original, ...round.decoys]) {
    const key = comparisonKey(text);
    const group = groups.get(key);
    // eslint-disable-next-line functional/immutable-data -- local grouping accumulator
    groups.set(key, {
      text: group?.text ?? text,
      authors: [...(group?.authors ?? []), author],
    });
  }
  // String comparison is locale-independent. Group before sorting to keep first spelling.
  return [...groups]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, entry]) => entry);
}

export function assertValidRoundState(state: RoundState): void {
  const fail = (reason: string): never => {
    throw new StateFailureError(`Invalid round state: ${reason}`);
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
    "generating",
    "finished",
    "failed",
  ];
  if (!validPhases.includes(state.phase)) fail(`invalid phase ${state.phase}`);
  if (!state.startedAt || state.startedAt <= 0) fail("missing or invalid start time");

  if (state.phase === "failed") return;

  for (const key of ["matches", "votes"] as const) {
    const map = state[key];
    if (!map || typeof map !== "object" || Array.isArray(map))
      fail("invalid or missing " + key);
  }
  if (!Array.isArray(state.decoys)) fail("invalid or missing decoys");
  const skipped = state.phase === "finished" && state.outcome === "skipped";
  if (state.phase === "finished") {
    if (state.outcome !== "scored" && !skipped) fail("missing round outcome");
    if (skipped) {
      if (state.reason !== "prompt_timeout" && !imageFailures.includes(state.reason))
        fail("invalid skip reason");
      if (state.players.some((id) => state.scores?.[id] !== 0))
        fail("skipped round must have zero scores");
    }
  } else if (state.scores !== undefined) fail("scores before finish");

  const waiting = state.phase === "prompt" || state.phase === "generating";
  if (waiting || skipped) {
    if (
      state.imageUrl !== undefined ||
      state.decoys.length ||
      Object.keys(state.matches).length ||
      Object.keys(state.votes).length
    )
      fail("unexpected data before image");
  } else if (!state.imageUrl || !validImageUrl(state.imageUrl))
    fail("missing or invalid image URL");
  if (state.phase === "prompt" || (skipped && state.reason === "prompt_timeout")) {
    if (state.originalPrompt !== undefined) fail("unexpected original prompt");
  } else if (typeof state.originalPrompt !== "string")
    fail("missing real prompt from active player");
  const players = guessers(state);
  const originalKey = comparisonKey(state.originalPrompt ?? "");
  if (state.originalPrompt !== undefined && !originalKey) fail("empty original prompt");
  if (new Set(state.decoys.map((d) => d.author)).size !== state.decoys.length)
    fail("duplicate decoy author");
  for (const { author, text } of state.decoys) {
    if (!players.includes(author)) fail("invalid decoy author");
    const key = typeof text === "string" ? comparisonKey(text) : "";
    if (!key || key === originalKey) fail("invalid decoy text");
  }

  const entries = ballot(state);
  if (state.phase === "voting" && entries.length < 3) fail("insufficient voting options");
  for (const [id, index] of Object.entries(state.votes)) {
    if (!["voting", "finished"].includes(state.phase) || entries.length < 3)
      fail("vote without ballot");
    if (!players.includes(id) || matched(state, id)) fail("ineligible voter");
    const choice = entries[index];
    if (!Number.isInteger(index) || !choice || choice.authors.includes(id))
      fail("invalid vote");
  }
  if (state.phase === "finished") {
    const scores = state.scores;
    if (!scores) return fail("missing scores");
    for (const pid of state.players) {
      const val = scores[pid];
      if (val === undefined) fail(`missing score entry for ${pid}`);
      if (typeof val !== "number") fail(`invalid score value for ${pid}`);
    }
  }
}
