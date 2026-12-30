import { comparisonKey } from "../../src/mvcc/rules.js";
import type { VisibleRoundState, privateRound } from "../../src/mvcc/visibility.js";

import { displayBallot } from "./ballot.js";
import { results } from "./results.js";
import { byId } from "./shared.js";

const skipMessages: Record<NonNullable<VisibleRoundState["reason"]>, string> = {
  prompt_timeout: "The prompt deadline passed.",
  image_failure:
    "The provider returned no usable image. Try a different prompt or model.",
  image_timeout: "Image generation timed out. Try a faster model.",
  image_auth:
    "The image provider connection is unavailable. The host should check the account or reconnect in the lobby.",
  image_credits:
    "The image account has insufficient credits. The host can top up or start a free local room.",
  image_rate_limit:
    "The image provider is busy. Wait a moment before starting another round.",
  image_moderation:
    "The provider’s safety filter blocked this request. Try a different prompt.",
  image_settings:
    "The provider rejected the request. Check the prompt and room settings.",
  image_unavailable:
    "The image model is unavailable. Try again later or choose another model.",
  image_network: "The server couldn’t reach the image provider. Try again later.",
};

export type Mine = ReturnType<typeof privateRound>;
export function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  style = "",
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = style;
  return el;
}
export function button(
  label: string,
  click: () => void,
  style = "secondary",
): HTMLButtonElement {
  const el = node("button", label, style);
  el.type = "button";
  el.onclick = click;
  return el;
}

export function heading(label: string, title: string, description: string): void {
  byId("phase-label").textContent = label;
  byId("phase-title").textContent = title;
  byId("description").textContent = description;
}
const descriptions = new Map([
  [
    "/samples/lake.svg",
    "A white sailboat on still water, with purple mountains and a large pink moon behind it.",
  ],
  [
    "/samples/coast.svg",
    "Birds fly above waves and a striped lighthouse on a rocky shore at sunset.",
  ],
  [
    "/samples/cabin.svg",
    "A red cabin among snow-covered evergreens beneath green northern lights.",
  ],
  [
    "/samples/desert.svg",
    "Two striped hot air balloons float above orange dunes, cacti and distant mesas.",
  ],
]);

export function picture(url: string | undefined, sample: boolean): void {
  const box = byId("picture");
  box.hidden = !url;
  box.replaceChildren();
  if (!url) return;
  const image = node("img");
  image.alt = descriptions.get(url) ?? "Image for this round";
  image.onerror = (): void =>
    box.replaceChildren(
      node("p", "Image unavailable."),
      button("Retry image", () => picture(url, sample)),
    );
  image.src = url;
  box.append(image);
  if (sample) box.append(node("small", "Sample image · Local mode"));
}

export function renderRound(
  round: VisibleRoundState,
  self: string,
  name: (id: string) => string,
  mine: Mine | null,
  submit: (action: string, body: object) => Promise<void>,
): void {
  const area = byId("actions");
  area.replaceChildren();
  const giver = round.activePlayer === self;
  const playing = round.players.includes(self);
  const author = name(round.activePlayer);
  function write(decoy: boolean): void {
    const form = node("form", "", "stack");
    const label = node("label", decoy ? "Your decoy" : "Your secret prompt", "field");
    const input = node("textarea");
    input.required = true;
    input.rows = 3;
    input.placeholder = decoy
      ? "What might have made this image?"
      : "Describe an image for your friends…";
    label.append(input);
    const send = node("button", decoy ? "Submit decoy" : "Submit prompt", "primary");
    form.onsubmit = async (event): Promise<void> => {
      event.preventDefault();
      if (send.disabled) return;
      if (!comparisonKey(input.value)) {
        input.setCustomValidity("Enter more than spaces or punctuation.");
        input.reportValidity();
        return;
      }
      send.disabled = input.readOnly = true;
      try {
        await submit(decoy ? "decoy" : "prompt", { prompt: input.value });
      } finally {
        send.disabled = input.readOnly = false;
      }
    };
    input.oninput = (): void => input.setCustomValidity("");
    form.append(label, send);
    area.append(form);
  }
  switch (round.phase) {
    case "prompt":
      heading(
        "Secret prompt",
        giver ? "Create the image" : author + " is writing",
        giver
          ? "Only you can see your prompt until the reveal."
          : "Get ready to write a convincing decoy.",
      );
      if (giver && mine && !mine.prompt) write(false);
      break;
    case "generating":
      heading(
        "Prompt received",
        "Creating the image…",
        "Decoy submissions open as soon as the image is ready.",
      );
      break;
    case "guessing": {
      heading(
        "Decoys",
        giver ? "Your image is ready" : "Bluff your friends",
        !playing
          ? "You’ll play in the next round."
          : giver
            ? "Wait for the others to write their decoys."
            : "Write a prompt that could have created this image.",
      );
      if (mine?.matched)
        area.append(
          node(
            "strong",
            "You matched the original! Your credit is safe. You won’t vote.",
          ),
        );
      if (mine?.prompt)
        area.append(
          node("p", (giver ? "Your prompt: " : "Decoy recorded: ") + mine.prompt),
        );
      else if (mine && !giver) {
        if (mine.matched)
          area.append(node("p", "You can still submit a different decoy."));
        write(true);
      }
      break;
    }
    case "voting": {
      const eligible = !!mine && !giver && !mine.matched && mine.vote === null;
      heading(
        "Vote",
        "Which prompt made this image?",
        !playing
          ? "You’ll play in the next round."
          : giver
            ? "You wrote the original. Waiting for votes."
            : mine?.matched
              ? "You already matched the original. No vote needed."
              : mine?.vote != null
                ? "Vote recorded."
                : eligible
                  ? "Choose one prompt. Your vote is final."
                  : "Loading choices…",
      );
      const entries = displayBallot(
        round.ballot ?? [],
        "ballot:" + round.id + ":" + self,
        sessionStorage,
      );
      const group = node("fieldset", "", "stack");
      for (const entry of entries) {
        const own =
          !giver &&
          !!mine?.prompt &&
          comparisonKey(entry.text) === comparisonKey(mine.prompt);
        const chosen = mine?.vote === entry.index;
        const choice = button(
          entry.text + (own ? " · Your decoy" : chosen ? " ✓" : ""),
          async () => {
            group.disabled = true;
            try {
              await submit("vote", { promptIndex: entry.index });
            } finally {
              group.disabled = false;
            }
          },
          chosen ? "primary" : "secondary",
        );
        choice.disabled = own || !eligible;
        group.append(choice);
      }
      area.append(group);
      break;
    }
    case "failed":
      heading(
        "Round stopped",
        "Something went wrong",
        "The host can start another round.",
      );
      break;
    case "finished": {
      if (round.outcome === "skipped") {
        heading(
          "No points awarded",
          "Round skipped",
          skipMessages[round.reason ?? "image_failure"],
        );
        break;
      }
      const result = results(round);
      heading("Round results", "The reveal", result.summary);
      for (const option of [...result.options].sort(
        (a, b) => Number(b.original) - Number(a.original),
      )) {
        const card = node("div", "", option.original ? "answer original" : "answer");
        card.append(
          node(
            "p",
            (option.original ? "Original" : "Decoy") +
              " · " +
              option.authors.map(name).join(", "),
            "eyebrow",
          ),
          node("strong", option.text),
        );
        if (option.voters.length)
          card.append(node("p", "Votes from " + option.voters.map(name).join(", ")));
        area.append(card);
      }
      if (result.matches.length)
        area.append(
          node("p", "Independent matches: " + result.matches.map(name).join(", ")),
        );
      break;
    }
  }
}
