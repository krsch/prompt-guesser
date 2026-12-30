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
    const previewHost = process.env["CODEX_PREVIEW_HOST"];
    const origin = previewHost ? `https://${previewHost}` : c.req.url;
    const callback = new URL("/api/images/callback", origin).href;
    return c.redirect(accounts.connect(c.get("session"), callback));
  });
  app.get("/api/images/callback", auth, async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    try {
      const connected = await accounts.complete(c.get("session"), c.req.query("code"));
      return c.redirect(connected ? "/lobby" : "/lobby?connect=failed");
    } catch (error) {
      const status =
        error instanceof Error && /^OpenRouter HTTP (\d{3})$/.exec(error.message);
      return c.redirect("/lobby?connect=" + (status ? status[1] : "network"));
    }
  });
  app.delete("/api/images/account", auth, (c) => {
    accounts.disconnect(c.get("session"));
    return c.json({ ok: true });
  });
  app.get("/api/images", auth, async (c) => {
    const session = c.get("session");
    const billing = c.req.query("billing") === "server" ? "server" : "personal";
    const models = await accounts.catalog(session, billing).catch(() => []);
    return c.json({
      serverAvailable: accounts.serverAvailable,
      connected: !!accounts.get(session.playerId),
      replay: previous.has(session),
      openai: !!openai,
      models,
      capabilities:
        accounts
          .get(session.playerId, billing)
          ?.catalog.filter((m) => m.aspectRatios.length || m.resolutions.length) ?? [],
    });
  });
  app.get("/api/images/price", auth, async (c) => {
    const billing = c.req.query("billing") === "server" ? "server" : "personal";
    const account = accounts.get(c.get("playerId"), billing);
    const model = c.req.query("model");
    if (!model || !account?.catalog.some((m) => m.id === model)) return c.json({}, 400);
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
