import { comparisonKey } from "@prompt-guesser/core/mvcc/rules.js";

import type { ImageGenerator } from "./core.js";

export const scenes = [
  {
    url: "/samples/lake.svg",
    keywords: [
      "sail",
      "boat",
      "lake",
      "mountain",
      "moon",
      "moonlit",
      "pink",
      "yacht",
      "fjord",
      "water",
    ],
    prompts: [
      "A lone sailboat on a turquoise lake beneath a pink moon",
      "A paper boat drifting between violet mountains at sunset",
      "A retro travel poster of a mountain lake with a white sailboat",
      "A tiny sailboat crossing the reflection of a giant rose moon",
      "A pastel alpine sunset in geometric cut paper",
      "Two cream sails on still blue water, a peach sun behind the peaks",
      "A minimalist pink and purple seascape with a single yacht",
      "A moonlit voyage through a fjord in the style of a screen print",
    ],
  },
  {
    url: "/samples/desert.svg",
    keywords: [
      "desert",
      "balloon",
      "sand",
      "cactus",
      "cacti",
      "dune",
      "mesa",
      "sky",
      "sunrise",
      "canyon",
    ],
    prompts: [
      "Striped hot air balloons over an orange desert",
      "A sunrise balloon race above a canyon in Arizona",
      "Vintage postcard of a red balloon and a cactus",
      "A pair of balloons floating over ochre sand dunes",
      "A giant striped balloon drifting past flat topped mesas",
      "A cactus watching a desert festival from a hill",
      "Hot air balloons at dawn in the American Southwest",
      "Two tiny baskets suspended high above a sea of sand",
    ],
  },
  {
    url: "/samples/cabin.svg",
    keywords: [
      "snow",
      "snowy",
      "winter",
      "cabin",
      "pine",
      "aurora",
      "northern",
      "forest",
      "house",
      "light",
      "night",
      "tree",
      "star",
    ],
    prompts: [
      "A red cabin tucked away in a snowy pine forest",
      "Northern lights over a tiny house with warm windows",
      "A winter postcard from the Arctic Circle",
      "A snowbound lodge beneath a green aurora",
      "A cozy cabin at night, surrounded by fir trees",
      "Smoke curls above a lone red house in the snow",
      "A starlit winter sky painted with ribbons of mint",
      "A Scandinavian forest in winter with a single glowing window",
    ],
  },
  {
    url: "/samples/coast.svg",
    keywords: [
      "lighthouse",
      "coast",
      "coastal",
      "ocean",
      "sea",
      "cliff",
      "gull",
      "seagull",
      "wave",
      "beacon",
      "island",
      "beach",
      "bird",
    ],
    prompts: [
      "A striped lighthouse on an island in a teal sea",
      "Seagulls over a rocky headland at sunset",
      "A coastal beacon casts its light across the ocean",
      "An old travel poster of a lighthouse on a windswept cliff",
      "Waves breaking on a rocky coast beneath circling birds",
      "A red and white tower guarding a quiet bay",
      "The last rays of daylight at a seaside lookout",
      "A flock of gulls above a lighthouse in a flat vector style",
    ],
  },
] as const;

export function pick<T>(choices: readonly T[], random: () => number = Math.random): T {
  const value = choices[Math.floor(random() * choices.length)];
  if (value === undefined) throw new Error("Cannot choose from an empty set");
  return value;
}

export function relevance(text: string, keywords: readonly string[]): number {
  const words = comparisonKey(text).split(" ");
  return keywords.filter((key) =>
    words.some((word) => word === key || word === key + "s"),
  ).length;
}

export class SampleGenerator implements ImageGenerator {
  constructor(private readonly delayMs = 3000) {
    if (!Number.isFinite(delayMs) || delayMs < 0)
      throw new Error("SAMPLE_IMAGE_DELAY_MS must be nonnegative");
  }
  async generate(prompt: string): Promise<string> {
    const exact = scenes.find((scene) =>
      scene.prompts.some((text) => comparisonKey(text) === comparisonKey(prompt)),
    );
    const scores = scenes.map((scene) => relevance(prompt, scene.keywords));
    const best = Math.max(...scores);
    const scene = exact ?? pick(scenes.filter((_, i) => scores[i] === best));
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    return scene.url;
  }
}
