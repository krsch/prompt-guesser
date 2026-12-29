import { expect, it } from "vitest";

import { CaptionStrategy } from "../src/botStrategy.js";
import { scenes } from "../src/samples.js";

it("avoids repeating a scene and replaces a matched caption regardless of case", () => {
  const strategy = new CaptionStrategy(() => 0);
  const lake = scenes[0];
  expect(strategy.prompt(lake.url)).toBe(scenes[1].prompts[0]);
  expect(strategy.decoy(lake.url, lake.prompts[0].toUpperCase())).toBe(lake.prompts[1]);
});

it("weights eligible captions by subject and retains their original ballot indices", () => {
  const strategy = new CaptionStrategy(() => 0.5);
  const choices = [
    { index: 1, text: "A lighthouse above the waves" },
    { index: 4, text: "Snowy cabin in the forest" },
  ];
  expect(strategy.vote("/samples/coast.svg", choices)).toBe(1);
  expect(strategy.vote("/samples/cabin.svg", choices)).toBe(4);
});
