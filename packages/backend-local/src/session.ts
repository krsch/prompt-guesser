/* eslint-disable functional/immutable-data -- in-memory transport store */
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { randomUUID } from "node:crypto";

import type { Player, PlayerId } from "./core.js";

const cookieName = "pg-session";
const lifetimeSeconds = 60 * 60 * 24 * 30;

export interface Session {
  readonly id: string;
  readonly playerId: PlayerId;
  readonly expiresAt: number;
}

export interface SessionStore {
  create(player: Player): Session;
  get(id: string): Session | undefined;
  forPlayer(id: PlayerId): Session | undefined;
  revoke(id: string): void;
  player(id: PlayerId): Player;
}

export function createSessionStore(): SessionStore {
  const sessions = new Map<string, Session>();
  const current = new Map<PlayerId, string>();
  const players = new Map<PlayerId, Player>();
  return {
    create(player): Session {
      players.set(player.id, player);
      const session = {
        id: randomUUID(),
        playerId: player.id,
        expiresAt: Date.now() + lifetimeSeconds * 1000,
      };
      sessions.set(session.id, session);
      current.set(player.id, session.id);
      return session;
    },
    get(id): Session | undefined {
      const session = sessions.get(id);
      if (session && session.expiresAt <= Date.now()) {
        this.revoke(id);
        return undefined;
      }
      return session;
    },
    forPlayer(id): Session | undefined {
      const key = current.get(id);
      return key ? this.get(key) : undefined;
    },
    revoke(id): void {
      const session = sessions.get(id);
      if (session && current.get(session.playerId) === id)
        current.delete(session.playerId);
      sessions.delete(id);
    },
    player(id): Player {
      const player = players.get(id);
      if (!player) throw new Error("Missing player profile");
      return player;
    },
  };
}

export function readSession(c: Context, store: SessionStore): Session | undefined {
  const id = getCookie(c, cookieName);
  return id ? store.get(id) : undefined;
}

export function logout(c: Context, store: SessionStore): void {
  const id = getCookie(c, cookieName);
  if (id) store.revoke(id);
  deleteCookie(c, cookieName, { path: "/" });
}

export function loginGuest(c: Context, store: SessionStore, name: string): Player {
  const previous = readSession(c, store);
  if (previous) store.revoke(previous.id);
  const player = { id: randomUUID(), name };
  const session = store.create(player);
  setCookie(c, cookieName, session.id, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: lifetimeSeconds,
  });
  return player;
}

type AuthEnv = {
  readonly Variables: { readonly playerId: PlayerId; readonly session: Session };
};
export function requireSession(store: SessionStore): MiddlewareHandler<AuthEnv> {
  return createMiddleware<AuthEnv>(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const session = readSession(c, store);
    if (!session)
      return c.json(
        { error: { code: "unauthorized", message: "Session required" } },
        401,
      );
    c.set("playerId", session.playerId);
    c.set("session", session);
    await next();
  });
}
