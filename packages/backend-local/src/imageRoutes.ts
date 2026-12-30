import type { Hono } from "hono";

import { pricing } from "./adapters/OpenRouter.js";
import type { ImageProviders } from "./images.js";
import { requireSession, type SessionStore } from "./session.js";

export function attachImageRoutes(
  app: Hono,
  sessions: SessionStore,
  { accounts, previous, openai }: ImageProviders,
): void {
  const auth = requireSession(sessions);
  app.get("/api/images/connect", auth, (c) => {
    const callback = new URL("/api/images/callback", c.req.url).href;
    return c.redirect(accounts.connect(c.get("session"), callback));
  });
  app.get("/api/images/callback", auth, async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const connected = await accounts
      .complete(c.get("session"), c.req.query("code"))
      .catch(() => false);
    return c.redirect(connected ? "/lobby" : "/lobby?connect=failed");
  });
  app.delete("/api/images/account", auth, (c) => {
    accounts.disconnect(c.get("session"));
    return c.json({ ok: true });
  });
  app.get("/api/images", auth, async (c) => {
    const session = c.get("session");
    const models = await accounts.catalog(session).catch(() => []);
    return c.json({
      connected: !!accounts.get(session.playerId),
      replay: previous.has(session),
      openai: !!openai,
      models,
    });
  });
  app.get("/api/images/price", auth, async (c) => {
    const account = accounts.get(c.get("playerId"));
    const model = c.req.query("model");
    if (!model || !account?.catalog.includes(model)) return c.json({}, 400);
    try {
      const prices = await pricing(account.key, model);
      const costs = prices
        .filter((p) => p.billable === "output_image" && p.unit === "image")
        .map((p) => Number(p.cost_usd))
        .filter(Number.isFinite);
      return c.json({ from: costs.length ? Math.min(...costs) : null });
    } catch {
      return c.json({ from: null });
    }
  });
}
