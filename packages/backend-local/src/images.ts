/* eslint-disable functional/immutable-data -- session credentials and room bindings stay in process */
import type { Hono } from "hono";
import { createHash, randomBytes } from "node:crypto";

import { exchange, generateImage, models, pricing } from "./adapters/OpenRouter.js";
import type { ImageGenerator } from "./core.js";
import { requireSession, type Session, type SessionStore } from "./session.js";

const offline =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#21234c"/><circle cx="245" cy="164" r="90" fill="#ffac69"/><path fill="#856bc9" d="M0 300L130 150L400 380V400H0"/><path fill="#41beb7" d="M0 390L330 210L400 270V400H0"/></svg>';
interface Account {
  readonly id: symbol;
  readonly key: string;
  readonly catalog: readonly string[];
}
interface Room {
  readonly connection: symbol | undefined;
  readonly replay: string | undefined;
  readonly sessionId: string;
  readonly model: string;
}
export class RoomImages implements ImageGenerator {
  private readonly pending = new WeakMap<
    Session,
    { readonly verifier: string; readonly expires: number }
  >();
  private readonly accounts = new WeakMap<Session, Account>();
  private readonly rooms = new Map<string, Room>();
  private readonly previous = new WeakMap<Session, string>();
  constructor(
    private readonly sessions: SessionStore,
    private readonly legacy?: ImageGenerator,
  ) {}

  attach(app: Hono): void {
    app.get("/api/images/sample.svg", (c) =>
      c.body(offline, 200, { "Content-Type": "image/svg+xml" }),
    );
    const auth = requireSession(this.sessions);
    app.get("/api/images/connect", auth, (c) => {
      const session = c.get("session");
      const verifier = randomBytes(32).toString("base64url");
      this.pending.set(session, { verifier, expires: Date.now() + 600000 });
      const params = new URLSearchParams({
        callback_url: new URL("/api/images/callback", c.req.url).href,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        key_label: "Prompt Guesser",
      });
      return c.redirect("https://openrouter.ai/auth?" + params);
    });
    app.get("/api/images/callback", auth, async (c) => {
      const session = c.get("session");
      const challenge = this.pending.get(session);
      this.pending.delete(session);
      const code = c.req.query("code");
      c.header("Referrer-Policy", "no-referrer");
      if (challenge && challenge.expires > Date.now() && code) {
        try {
          const key = await exchange(code, challenge.verifier);
          this.accounts.set(session, { id: Symbol(), key, catalog: [] });
          return c.redirect("/lobby");
        } catch {
          return c.redirect("/lobby?connect=failed");
        }
      }
      return c.redirect("/lobby?connect=failed");
    });
    app.delete("/api/images/account", auth, (c) => {
      const session = c.get("session");
      this.accounts.delete(session);
      this.pending.delete(session);
      return c.json({ ok: true });
    });
    app.get("/api/images", auth, async (c) => {
      const session = c.get("session");
      const account = this.accounts.get(session);
      const status = {
        connected: !!account,
        replay: this.previous.has(session),
        openai: !!this.legacy,
      };
      if (!account) return c.json({ ...status, models: [] });
      try {
        const catalog = await models(account.key);
        if (this.accounts.get(session) === account)
          this.accounts.set(session, { ...account, catalog });
        return c.json({ ...status, models: catalog });
      } catch {
        return c.json({ ...status, models: [] });
      }
    });
    app.get("/api/images/price", auth, async (c) => {
      const account = this.accounts.get(c.get("session"));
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

  bind(gameId: string, session: Session, model: string): boolean {
    if (model === "mock") return true;
    const account = this.accounts.get(session);
    const replay = model === "replay" ? this.previous.get(session) : undefined;
    const available =
      (model === "openai" && this.legacy) || replay || account?.catalog.includes(model);
    if (!available) return false;
    this.rooms.set(gameId, {
      sessionId: session.id,
      model,
      connection: account?.id,
      replay,
    });
    return true;
  }

  async generate(prompt: string, options?: Record<string, unknown>): Promise<string> {
    const room = this.rooms.get(String(options?.["gameId"]));
    if (!room) return "/api/images/sample.svg";
    const session = this.sessions.get(room.sessionId);
    if (!session) throw new Error("Host session expired");
    if (room.replay) return room.replay;
    const account = this.accounts.get(session);
    if (room.model === "openai" && this.legacy) return this.legacy.generate(prompt);
    if (!account || account.id !== room.connection)
      throw new Error("OpenRouter disconnected");
    const image = await generateImage(account.key, room.model, prompt);
    this.previous.set(session, image);
    return image;
  }
}
