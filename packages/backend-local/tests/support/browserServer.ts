import { BotReactor } from "../../src/bots.js";
import { CaptionStrategy } from "../../src/botStrategy.js";
import { startServer } from "../../src/main.js";

// Use minimum delays and cycle through distinct captions and ballot choices.
let draw = 0;
const strategy = new CaptionStrategy(() => (draw++ % 8) / 8);
await startServer(new BotReactor(0, () => 0, strategy));
