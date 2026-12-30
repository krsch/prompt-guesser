import { comparisonKey } from "@prompt-guesser/core/mvcc/rules.js";

import { pick, relevance, scenes } from "./samples.js";

type Choice = { readonly index: number; readonly text: string };

// Deliberately limit decisions to information available to the player.
export interface BotStrategy {
  prompt(previousImage: string | undefined): string;
  decoy(image: string, ownMatch: string | undefined): string;
  vote(image: string, choices: readonly Choice[]): number;
}

export class CaptionStrategy implements BotStrategy {
  constructor(
    private readonly random: () => number = Math.random,
    private readonly description?: {
      readonly prompts: readonly string[];
      readonly keywords: readonly string[];
    },
  ) {}

  prompt(previousImage: string | undefined): string {
    const scene = pick(
      scenes.filter((candidate) => candidate.url !== previousImage),
      this.random,
    );
    return pick<string>(scene.prompts, this.random);
  }

  decoy(image: string, ownMatch: string | undefined): string {
    const scene =
      this.description ??
      scenes.find((candidate) => candidate.url === image) ??
      pick(scenes, this.random);
    const pool: readonly string[] = scene.prompts;
    return pick(
      ownMatch
        ? pool.filter((text) => comparisonKey(text) !== comparisonKey(ownMatch))
        : pool,
      this.random,
    );
  }

  vote(image: string, choices: readonly Choice[]): number {
    const keywords =
      this.description?.keywords ??
      scenes.find((candidate) => candidate.url === image)?.keywords ??
      [];
    const weighted = choices.flatMap((choice) =>
      Array.from({ length: 1 + relevance(choice.text, keywords) }, () => choice.index),
    );
    return pick(weighted, this.random);
  }
}

export function strategyFromCaptions(
  captions: readonly string[],
  random: () => number,
): BotStrategy {
  const prompts = [
    ...new Map(captions.map((text) => [comparisonKey(text), text])).values(),
  ].filter((text) => comparisonKey(text));
  if (prompts.length < 2) throw new Error("Need two distinct captions for a match retry");
  const keywords = [
    ...new Set(
      prompts
        .flatMap((text) => comparisonKey(text).split(" "))
        .filter((word) => word.length > 3),
    ),
  ];
  return new CaptionStrategy(random, { prompts, keywords });
}
