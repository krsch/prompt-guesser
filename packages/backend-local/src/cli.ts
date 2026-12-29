import { createConsoleLogger } from "./logger.js";
import { startServer } from "./main.js";

void startServer().catch((error) => {
  createConsoleLogger("backend-local").error("Failed to start backend", { error });
  process.exit(1);
});
