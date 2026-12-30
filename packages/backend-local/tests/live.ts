import { generateImage, models, pricing } from "../src/adapters/OpenRouter.js";

const key = process.env["OPENROUTER_TEST_KEY"];
if (!key)
  throw new Error("Set OPENROUTER_TEST_KEY to a dedicated key with a spending cap.");
const model = process.env["OPENROUTER_TEST_MODEL"] ?? "sourceful/riverflow-v2-fast";
if (!(await models(key)).includes(model)) throw new Error("Test model unavailable");
// The smoke test sends no reference images, fonts or other media.
const prices = (await pricing(key, model)).filter((p) => p.billable === "output_image");
if (
  !prices.length ||
  prices.some((p) => p.unit !== "image" || !(p.cost_usd >= 0 && p.cost_usd <= 0.05))
)
  throw new Error("Expected output pricing up to $0.05 per image. Skipping generation.");
const image = await generateImage(key, model, "A small yellow sailboat on a blue lake");
if (
  !image.startsWith("data:image/") ||
  Buffer.from(image.split(",")[1] ?? "", "base64").length < 100
)
  throw new Error("Expected inline image bytes");
console.log("Received an image from", model);
