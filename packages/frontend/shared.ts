import type { Player } from "../../src/mvcc/types.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function signIn(expired: boolean): void {
  const url = new URL("/login", location.origin);
  const room = location.pathname.match(/^\/game\/([\w-]+)$/);
  const next = room ? "/lobby?room=" + room[1] : location.pathname + location.search;
  url.searchParams.set("next", next);
  if (expired) url.searchParams.set("expired", "1");
  location.replace(url.href);
}

export async function api<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    "/api" + path,
    body === undefined
      ? { cache: "no-store", signal: signal ?? null }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (response.status === 401) signIn(true);
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(data?.error?.message ?? response.statusText, response.status);
  return data;
}

export interface Session extends Player {
  sample: boolean;
  now: () => number;
}

export async function session(): Promise<Session | null> {
  const start = performance.now();
  const response = await fetch("/api/session", { cache: "no-store" });
  const midpoint = (start + performance.now()) / 2;
  if (response.status === 401) {
    signIn(false);
    return null;
  }
  if (!response.ok) throw new Error("Could not load your guest session.");
  const serverTime = Number(response.headers.get("X-Server-Time"));
  const player: Player = await response.json();
  return {
    ...player,
    sample: response.headers.get("X-Image-Source") === "sample",
    now: () => (serverTime ? serverTime + performance.now() - midpoint : Date.now()),
  };
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : "Please try again.";
}
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing element " + id);
  return element as T;
}
