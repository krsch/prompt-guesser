import type { Player } from "../../src/mvcc/types.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(
    "/api" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(data?.error?.message ?? response.statusText, response.status);
  return data;
}

export async function session(): Promise<Player | null> {
  try {
    return await api<Player>("/session");
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error;
    location.replace(
      "/login?next=" + encodeURIComponent(location.pathname + location.search),
    );
    return null;
  }
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : "Please try again.";
}
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing element " + id);
  return element as T;
}
