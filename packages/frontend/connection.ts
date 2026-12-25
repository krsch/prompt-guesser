import type { VisibleGameState } from "../../src/mvcc/visibility.js";

import { api, ApiError, message } from "./shared.js";

// Keep HTTP snapshots available during the handshake and while reconnecting.
export function followRoom(
  path: string,
  code: string,
  receive: (game: VisibleGameState) => void,
  status: HTMLElement,
): (state: VisibleGameState) => void {
  let socket: WebSocket | undefined;
  let poll: number | undefined;
  let retry: number | undefined;
  let backoff = 1000;
  let stopped = false;
  let request: AbortController | undefined;
  let previous = "";
  function deliver(state: VisibleGameState): void {
    const key = JSON.stringify(state);
    if (key !== previous) {
      receive(state);
      previous = key;
    }
  }
  function stop(): void {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(poll);
    request?.abort();
    socket?.close();
  }
  async function snapshot(): Promise<void> {
    clearTimeout(poll);
    request?.abort();
    const pending = new AbortController();
    request = pending;
    const timeout = window.setTimeout(() => pending.abort(), 8000);
    try {
      const state = await api<VisibleGameState>(path, undefined, pending.signal);
      if (stopped || request !== pending) return;
      deliver(state);
      if (socket?.readyState === WebSocket.OPEN) {
        status.textContent = "";
        return;
      }
      status.textContent = "Using periodic updates while connecting…";
    } catch (error) {
      if (stopped || request !== pending) return;
      if (error instanceof ApiError && error.status === 404) {
        status.textContent = "Room not found. Check the code or ask for a new invite.";
        stop();
        return;
      }
      status.textContent = message(error) + " Retrying…";
    } finally {
      clearTimeout(timeout);
      if (request === pending) request = undefined;
    }
    poll = window.setTimeout(() => void snapshot(), 2000);
  }
  // A command or a broadcast can finish while an older HTTP read is pending.
  function accept(state: VisibleGameState): void {
    if (stopped) return;
    request?.abort();
    request = undefined;
    clearTimeout(poll);
    deliver(state);
    if (socket?.readyState === WebSocket.OPEN) status.textContent = "";
    else poll = window.setTimeout(() => void snapshot(), 2000);
  }
  function connect(): void {
    const live = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/ws/" +
        encodeURIComponent(code),
    );
    socket = live;
    const handshake = window.setTimeout(() => live.close(), 8000);
    live.onopen = (): void => {
      clearTimeout(handshake);
      backoff = 1000;
      // Cover the gap between the initial fetch and the subscription.
      void snapshot();
    };
    live.onmessage = (event): void => {
      if (stopped) return;
      const update = JSON.parse(event.data);
      if (update.type !== "GameStateUpdated") return;
      accept(update.state);
    };
    live.onclose = (): void => {
      clearTimeout(handshake);
      if (stopped) return;
      status.textContent = "Live updates disconnected. Reconnecting…";
      retry = window.setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 15000);
      if (!request) void snapshot();
    };
  }
  window.addEventListener("pagehide", stop, { once: true });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  void snapshot();
  connect();
  return accept;
}
