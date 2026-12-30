import type { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

import { ConflictError } from "@prompt-guesser/core/mvcc/errors.js";
import { StateFailureError } from "@prompt-guesser/core/mvcc/errors.js";

import { createBackendApp } from "../src/app.js";
import { BotReactor } from "../src/bots.js";
import { SetRoundImage, PhaseTimeout } from "../src/core.js";
import type { GameId, GameService } from "../src/core.js";
import { relevance, SampleGenerator, scenes } from "../src/samples.js";
import type { BackendTestContext } from "./support/testContext.js";
import { createTestContext } from "./support/testContext.js";

function buildApp(testContext: BackendTestContext, port = 9999): Hono {
  return createBackendApp({
    port,
    gameStore: testContext.gameStore,
    bus: testContext.bus,
    logger: testContext.logger,
    defaultConfig: testContext.config,
    service: testContext.service,
    sessionStore: testContext.sessionStore,
  });
}

const json = (cookie: string, body: object): RequestInit => ({
  method: "POST",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify(body),
});

function cookieFor(ctx: BackendTestContext, id: string, name = id): string {
  return "pg-session=" + ctx.sessionStore.create({ id, name }).id;
}
async function joinPlayers(
  ctx: BackendTestContext,
  app: Hono,
  ids: readonly string[],
): Promise<void> {
  for (const id of ids) {
    const res = await app.request("/api/games/game-1/lobby/join", {
      method: "POST",
      headers: { cookie: cookieFor(ctx, id) },
    });
    expect(res.status).toBe(200);
  }
}

describe("backend-local HTTP routes", () => {
  it("reports health status", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext, 4321);

    const response = await app.request("/api/health");

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, config: { port: 4321 } });
    expect(typeof body["timestamp"]).toBe("number");
  });

  it("starts a round from the authenticated lobby roster", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    await joinPlayers(testContext, app, ["alice", "bob", "carol"]);
    const response = await app.request(`/api/games/${testContext.gameId}/rounds/start`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ players: ["injected"], activePlayer: "alice" }),
    });

    expect(response.status).toBe(201);
    const visible = (await response.json()) as {
      currentRound?: { id: string; state: { players: string[] } };
    };
    const location = response.headers.get("Location");
    expect(visible.currentRound?.state.players).toEqual([
      "host",
      "alice",
      "bob",
      "carol",
    ]);
    expect(testContext.scheduler.scheduled).toHaveLength(1);
    expect(testContext.scheduler.scheduled[0]).toMatchObject({
      gameId: testContext.gameId,
      roundId: visible.currentRound?.id,
      phase: "prompt",
      delayMs: testContext.config.promptDurationMs,
    });
    expect(location).toBe(
      `/api/games/${testContext.gameId}/rounds/${visible.currentRound?.id}`,
    );
  });

  it("returns 400 for invalid start payloads", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request(`/api/games/${testContext.gameId}/rounds/start`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ activePlayer: 123 }),
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toHaveProperty("error");
  });

  it("returns 400 for invalid params schema", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request(`/api/games//rounds/start`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ players: ["injected"], activePlayer: "alice" }),
    });

    expect(response.status).toBe(404);
  });

  it("fails to start a round for a missing game", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request(`/api/games/missing-game/rounds/start`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ players: ["injected"], activePlayer: "alice" }),
    });

    expect(response.status).toBe(404);
  });

  it("loads a round snapshot", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    await joinPlayers(testContext, app, ["carol", "dave", "erin"]);
    const startResponse = await app.request(
      `/api/games/${testContext.gameId}/rounds/start`,
      {
        method: "POST",
        headers: {
          cookie: cookieFor(testContext, "host", "Host"),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          players: ["carol", "dave", "erin"],
          activePlayer: "carol",
        }),
      },
    );
    const current = (await startResponse.json()) as { currentRound?: { id: string } };

    const roundId = current.currentRound?.id;
    const response = await app.request(
      `/api/games/${testContext.gameId}/rounds/${roundId}`,
    );

    expect(response.status).toBe(200);
    const snapshot = (await response.json()) as { players: string[]; phase: string };
    expect(snapshot.players).toEqual(["host", "carol", "dave", "erin"]);
    expect(snapshot.phase).toBe("prompt");
  });

  it("returns 404 when round is missing", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request(
      `/api/games/${testContext.gameId}/rounds/does-not-exist`,
    );

    expect(response.status).toBe(404);
  });

  it("handles OPTIONS preflight", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request("/api/games", { method: "OPTIONS" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("returns 413 when payload too large", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const bigBody = JSON.stringify({ host: "x".repeat(70 * 1024) });
    const response = await app.request("/api/games", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(bigBody.length),
      },
      body: bigBody,
    });

    expect(response.status).toBe(413);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("payload_too_large");
  });

  it("maps domain internal failure to 500", async () => {
    const testContext = createTestContext();
    const failingService = {
      run: vi.fn(async () => {
        throw new StateFailureError("boom");
      }),
    } as unknown as GameService;

    const app = buildApp({ ...testContext, service: failingService }, 9999);

    const response = await app.request(
      `/api/games/${testContext.gameId}/rounds/${testContext.gameId}/prompt`,
      {
        method: "POST",
        headers: {
          cookie: cookieFor(testContext, "host", "Host"),
          "content-type": "application/json",
        },
        body: JSON.stringify({ playerId: "p1", prompt: "hi" }),
      },
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
  });

  it("maps conflict domain error to 409", async () => {
    const testContext = createTestContext();
    const conflictService = {
      run: vi.fn(async () => {
        throw new ConflictError("conflict");
      }),
    } as unknown as GameService;

    const app = buildApp(
      {
        ...testContext,
        service: conflictService,
      },
      9999,
    );

    const response = await app.request(
      `/api/games/${testContext.gameId}/rounds/${testContext.gameId}/prompt`,
      {
        method: "POST",
        headers: {
          cookie: cookieFor(testContext, "host", "Host"),
          "content-type": "application/json",
        },
        body: JSON.stringify({ playerId: "p1", prompt: "hi" }),
      },
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("conflict");
  });

  it("creates a lobby and returns visible state", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const response = await app.request("/api/games", {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ host: "new-host" }),
    });

    expect(response.status).toBe(201);
    const location = response.headers.get("Location");
    const visible = (await response.json()) as {
      id: string;
      lobby: { players: string[] };
    };
    expect(visible.lobby.players).toEqual(["host"]);
    expect(location).toBe(`/api/games/${visible.id}`);
    const stored = await testContext.gameStore.loadGame(visible.id as GameId);
    expect(stored.lobby.players).toEqual(["host"]);
  });

  it("joins and leaves lobby via dedicated endpoints", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    const joinRes = await app.request(`/api/games/${testContext.gameId}/lobby/join`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "alice"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ playerId: "alice" }),
    });
    expect(joinRes.status).toBe(200);
    const afterJoin = (await joinRes.json()) as { lobby: { players: string[] } };
    expect(afterJoin.lobby.players).toEqual(["host", "alice"]);

    const leaveRes = await app.request(`/api/games/${testContext.gameId}/lobby/leave`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "alice"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ playerId: "alice" }),
    });
    expect(leaveRes.status).toBe(200);
    const afterLeave = (await leaveRes.json()) as { lobby: { players: string[] } };
    expect(afterLeave.lobby.players).toEqual(["host"]);
  });

  it("kicks a player from lobby", async () => {
    const testContext = createTestContext();
    const app = buildApp(testContext);

    await app.request(`/api/games/${testContext.gameId}/lobby/join`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "alice"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ playerId: "alice" }),
    });

    const kickRes = await app.request(`/api/games/${testContext.gameId}/lobby/kick`, {
      method: "POST",
      headers: {
        cookie: cookieFor(testContext, "host", "Host"),
        "content-type": "application/json",
      },
      body: JSON.stringify({ playerId: "alice" }),
    });

    expect(kickRes.status).toBe(200);
    const visible = (await kickRes.json()) as { lobby: { players: string[] } };
    expect(visible.lobby.players).toEqual(["host"]);
  });
});

it("issues distinct public guest IDs and private revocable session cookies", async () => {
  const ctx = createTestContext();
  const app = buildApp(ctx);
  const guest = async (): Promise<{ id: string; cookie: string }> => {
    const res = await app.request("https://localhost/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerName: " Alice " }),
    });
    expect(res.status).toBe(201);
    const profile = (await res.json()) as { id: string };
    expect(profile).toEqual({ id: expect.any(String), name: "Alice" });
    const header = res.headers.get("Set-Cookie") ?? "";
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"])
      expect(header).toContain(flag);
    const cookie = header.split(";")[0] ?? "";
    expect(cookie).not.toContain(profile.id);
    expect(
      await (await app.request("/api/session", { headers: { cookie } })).json(),
    ).toEqual(profile);
    return { id: profile.id, cookie };
  };
  const first = await guest(),
    second = await guest();
  expect(first.id).not.toBe(second.id);
  const headers = { cookie: first.cookie };
  const created = await app.request("/api/games", { method: "POST", headers });
  expect(created.headers.get("Set-Cookie")).toBeNull();
  expect(await created.json()).toMatchObject({
    players: { [first.id]: { id: first.id, name: "Alice" } },
    lobby: { host: first.id },
  });
  const path = created.headers.get("Location") + "/lobby/join";
  expect(
    (await app.request(path, { method: "POST", headers: { cookie: second.cookie } }))
      .status,
  ).toBe(400);
  expect((await app.request("/api/session", { method: "DELETE", headers })).status).toBe(
    204,
  );
  expect((await app.request("/api/session", { headers })).status).toBe(401);
  expect((await app.request("/api/games", { method: "POST", headers })).status).toBe(401);
  expect(
    (await app.request("/api/session", { headers: { cookie: second.cookie } })).status,
  ).toBe(200);
});

it("rejects expired sessions", async () => {
  const ctx = createTestContext();
  const session = ctx.sessionStore.create({ id: "p", name: "Guest" });
  vi.useFakeTimers();
  try {
    vi.setSystemTime(session.expiresAt);
    expect(
      (
        await buildApp(ctx).request("/api/session", {
          headers: { cookie: "pg-session=" + session.id },
        })
      ).status,
    ).toBe(401);
  } finally {
    vi.useRealTimers();
  }
});

it("protects host actions and ignores spoofed actors", async () => {
  const ctx = createTestContext(),
    app = buildApp(ctx);
  await joinPlayers(ctx, app, ["alice", "bob"]);
  for (const path of [
    "rounds/start",
    "lobby/kick",
    "lobby/leave",
    "lobby/join",
    "rounds/r/prompt",
    "rounds/r/decoy",
    "rounds/r/vote",
  ]) {
    expect(
      (await app.request("/api/games/game-1/" + path, { method: "POST" })).status,
    ).toBe(401);
  }
  const headers = { "content-type": "application/json", cookie: cookieFor(ctx, "alice") };
  for (const path of ["rounds/start", "lobby/kick", "lobby/leave"]) {
    const res = await app.request("/api/games/game-1/" + path, {
      method: "POST",
      headers,
      body: JSON.stringify({ host: "host", playerId: "bob" }),
    });
    expect(res.status).toBe(path === "lobby/leave" ? 200 : 400);
  }
  expect((await ctx.gameStore.loadGame(ctx.gameId)).lobby.players).toEqual([
    "host",
    "bob",
  ]);
});

it("keeps matches and ballots private across reconnects and reveals only after eligible votes", async () => {
  const ctx = createTestContext();
  const app = buildApp(ctx);
  const host = cookieFor(ctx, "host", "Host"),
    a = cookieFor(ctx, "a"),
    b = cookieFor(ctx, "b"),
    d = cookieFor(ctx, "d");
  await joinPlayers(ctx, app, ["a", "b", "d"]);
  const start = await app.request("/api/games/game-1/rounds/start", json(host, {}));
  const path = start.headers.get("Location");
  if (!path) throw new Error("Missing round path");
  const id = path.slice(path.lastIndexOf("/") + 1);
  const post = (
    who: string,
    action: string,
    body: object,
  ): ReturnType<typeof app.request> =>
    app.request(path + "/" + action, json(who, { ...body, playerId: "host" }));
  const me = (cookie: string): ReturnType<typeof app.request> =>
    app.request(path + "/me?playerId=host", { headers: { cookie } });
  expect((await me("")).status).toBe(401);
  expect((await post("", "prompt", { prompt: "hidden" })).status).toBe(401);
  expect((await post(a, "prompt", { prompt: "hidden" })).status).toBe(400);
  expect((await post(host, "prompt", { prompt: "Real!" })).status).toBe(200);
  const generating = await (await app.request(path)).json();
  expect(generating).toMatchObject({ phase: "generating" });
  expect(generating).not.toHaveProperty("imageUrl");
  expect(ctx.scheduler.scheduled.at(-1)).toMatchObject({
    phase: "generating",
    delayMs: ctx.config.generatingDurationMs,
  });
  await ctx.service.run(ctx.gameId, new SetRoundImage(id, "https://example.org/i"));
  const events = ctx.bus.events.length;
  expect(await (await post(a, "decoy", { prompt: "real" })).json()).toMatchObject({
    matched: true,
    prompt: null,
  });
  await post(a, "decoy", { prompt: "FIRST!" });
  await post(b, "decoy", { prompt: "first" });
  expect(ctx.bus.events).toHaveLength(events);
  expect(JSON.stringify(ctx.bus.events)).not.toContain("Real!");
  await post(d, "decoy", { prompt: "second" });
  const snapshot = (await (await app.request(path)).json()) as {
    ballot: { text: string; index: number }[];
  };
  expect(Object.keys(snapshot).sort()).toEqual([
    "activePlayer",
    "ballot",
    "id",
    "imageUrl",
    "phase",
    "players",
  ]);
  expect(snapshot.ballot.map((x) => x.text)).toEqual(["FIRST!", "Real!", "second"]);
  snapshot.ballot.forEach((entry, index) =>
    expect(entry).toEqual({ text: entry.text, index }),
  );
  expect(ctx.bus.events[events]?.event).toMatchObject({
    state: { currentRound: { state: snapshot } },
  });
  const real = snapshot.ballot.findIndex((entry) => entry.text === "Real!");
  expect((await post(a, "vote", { promptIndex: real })).status).toBe(400);
  await post(b, "vote", { promptIndex: real });
  expect(ctx.bus.events).toHaveLength(events + 1);
  expect(await (await app.request(path)).json()).toEqual(snapshot);
  expect(await (await me(a)).json()).toEqual({
    ok: true,
    matched: true,
    match: "real",
    prompt: "FIRST!",
    vote: null,
  });
  expect(await (await me(b)).json()).toEqual({
    ok: true,
    matched: false,
    match: null,
    prompt: "first",
    vote: real,
  });
  expect(await (await me(cookieFor(ctx, "a"))).json()).toEqual(
    await (await me(a)).json(),
  );
  expect((await me(cookieFor(ctx, "new-id", "a"))).status).toBe(403);
  expect((await me(cookieFor(ctx, "outside"))).status).toBe(403);
  await post(d, "vote", { promptIndex: real });
  const result = await (await app.request(path)).json();
  expect(result).toMatchObject({
    phase: "finished",
    outcome: "scored",
    matches: { a: "real" },
    votes: { b: real, d: real },
    scores: { host: 0, a: 2, b: 2, d: 2 },
    prompts: { host: "Real!", a: "FIRST!", b: "first", d: "second" },
    options: expect.arrayContaining([{ text: "FIRST!", authors: ["a", "b"] }]),
  });

  expect(ctx.bus.events[events + 1]?.event).toMatchObject({
    state: { currentRound: { state: result } },
  });
});

it("acknowledges a pending image, ignores retries and keeps skipped prompts private", async () => {
  let finish: (url: string) => void = () => {};
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const generate = vi.fn(() => pending);
  const ctx = createTestContext({ generate });
  const app = buildApp(ctx);
  await joinPlayers(ctx, app, ["a", "b"]);
  const headers = {
    "content-type": "application/json",
    cookie: cookieFor(ctx, "host", "Host"),
  };
  const start = await app.request("/api/games/game-1/rounds/start", {
    method: "POST",
    headers,
    body: "{}",
  });
  const path = start.headers.get("Location");
  if (!path) throw new Error("No round");
  const id = path.slice(path.lastIndexOf("/") + 1);
  const request = {
    method: "POST",
    headers,
    body: JSON.stringify({ prompt: "private text" }),
  };
  for (let i = 0; i < 2; i++) {
    const ack = await app.request(path + "/prompt", request);
    expect(await ack.json()).toMatchObject({ ok: true, prompt: "private text" });
  }
  expect(generate).toHaveBeenCalledTimes(1);
  expect(ctx.scheduler.scheduled.map((t) => t.phase)).toEqual(["prompt", "generating"]);
  await expect(
    ctx.service.run(ctx.gameId, new PhaseTimeout(id, "prompt")),
  ).rejects.toThrow("Phase already advanced");
  expect(await (await app.request(path)).json()).toMatchObject({ phase: "generating" });
  await ctx.service.run(ctx.gameId, new PhaseTimeout(id, "generating"));
  finish("https://example.com/late.png");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const skipped = await (await app.request(path)).json();
  expect(skipped).toMatchObject({
    phase: "finished",
    outcome: "skipped",
    reason: "image_timeout",
    scores: { host: 0, a: 0, b: 0 },
  });
  expect(skipped).not.toHaveProperty("imageUrl");
  expect(skipped).not.toHaveProperty("prompts");
  expect(JSON.stringify(ctx.bus.events)).not.toContain("private text");
  expect(ctx.bus.events.at(-1)?.event).toMatchObject({
    state: { currentRound: { state: skipped } },
  });
  expect(ctx.logger.error).not.toHaveBeenCalled();
});

it("lets only the host add bots, keeps seats distinct and accepts real guests", async () => {
  const ctx = createTestContext();
  const app = buildApp(ctx);
  const host = cookieFor(ctx, "host", "Host");
  const human = cookieFor(ctx, "human", "Pip");
  const path = "/api/games/game-1/lobby/";
  expect((await app.request(path + "join", json(human, {}))).status).toBe(200);
  expect((await app.request(path + "bot", json(human, {}))).status).toBe(400);
  for (let n = 0; n < 4; n++)
    expect((await app.request(path + "bot", json(host, {}))).status).toBe(200);
  expect((await app.request(path + "bot", json(host, {}))).status).toBe(400);
  const room = await ctx.gameStore.loadGame(ctx.gameId);
  expect(room.lobby.players).toHaveLength(6);
  expect(new Set(Object.values(room.players).map((p) => p.name)).size).toBe(6);
  expect(Object.values(room.players).filter((p) => p.bot)).toHaveLength(4);
  expect(room.players["human"]?.bot).toBeUndefined();
  const bot = room.lobby.players[2];
  expect((await app.request(path + "kick", json(host, { playerId: bot }))).status).toBe(
    200,
  );
  await app.request("/api/games/game-1/rounds/start", json(host, {}));
  expect((await app.request(path + "bot", json(host, {}))).status).toBe(400);
});

it("uses the configured generator, handles matches and shared decoys, and waits for the human", async () => {
  vi.useFakeTimers();
  try {
    // Always pick the first caption. Both guessers match, then share a replacement.
    const generate = vi.fn(async () => scenes[0].url);
    const ctx = createTestContext({ generate }, new BotReactor(0, () => 0));
    const app = buildApp(ctx);
    const cookie = cookieFor(ctx, "solo");
    const created = await app.request("/api/games?mode=quick", json(cookie, {}));
    const { id } = (await created.json()) as { id: string };
    const room = await ctx.gameStore.loadGame(id);
    expect(room.lobby.players).toHaveLength(4);
    const [, giver, ...bots] = room.lobby.players;
    const path = "/api/games/" + id + "/rounds/";
    await app.request(path + "start", json(cookie, { activePlayer: giver }));
    await vi.advanceTimersByTimeAsync(15000);
    expect(generate).toHaveBeenCalledExactlyOnceWith(scenes[0].prompts[0], {
      host: "solo",
      openRouterBilling: "personal",
      config: { provider: "mock" },
    });
    const round = (await ctx.gameStore.loadGame(id)).currentRound?.state;
    expect(round?.phase).toBe("guessing");
    expect(Object.keys(round?.matches ?? {})).toEqual(bots);
    expect(round?.decoys.map((d) => d.text)).toEqual([
      scenes[0].prompts[1],
      scenes[0].prompts[1],
    ]);
    const visible = await (await app.request(path + round?.id)).json();
    expect(visible).not.toHaveProperty("matches");
    expect(visible).not.toHaveProperty("decoys");
    await app.request(path + round?.id + "/decoy", json(cookie, { prompt: "My bluff" }));
    await vi.advanceTimersByTimeAsync(10000);
    const voting = (await ctx.gameStore.loadGame(id)).currentRound?.state;
    expect(voting?.phase).toBe("voting");
    expect(voting?.votes).toEqual({});
    expect(ctx.logger.error).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("lets the normal deadline handle an inactive bot", async () => {
  vi.useFakeTimers();
  try {
    const ctx = createTestContext(undefined, new BotReactor(1));
    const app = buildApp(ctx);
    const cookie = cookieFor(ctx, "host", "Host");
    const path = "/api/games/game-1/";
    await app.request(path + "lobby/bot", json(cookie, {}));
    await joinPlayers(ctx, app, ["a"]);
    const bot = (await ctx.gameStore.loadGame(ctx.gameId)).lobby.players[1];
    await app.request(path + "rounds/start", json(cookie, { activePlayer: bot }));
    await vi.advanceTimersByTimeAsync(10000);
    const current = (await ctx.gameStore.loadGame(ctx.gameId)).currentRound;
    if (!current) throw new Error("Missing round");
    expect(current.state.phase).toBe("prompt");
    await ctx.service.run(ctx.gameId, new PhaseTimeout(current.id, "prompt"));
    expect((await ctx.gameStore.loadGame(ctx.gameId)).currentRound?.state).toMatchObject({
      outcome: "skipped",
      reason: "prompt_timeout",
    });
  } finally {
    vi.useRealTimers();
  }
});

it("selects matching sample illustrations and honors the configured delay", async () => {
  vi.useFakeTimers();
  try {
    const generator = new SampleGenerator(2000);
    const ready = vi.fn();
    const images = Promise.all(
      scenes.map((scene) => generator.generate(scene.prompts[0])),
    );
    void images.then(ready);
    await vi.advanceTimersByTimeAsync(1999);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await images).toEqual(scenes.map((scene) => scene.url));
  } finally {
    vi.useRealTimers();
  }
});

it("ignores a delayed bot prompt when the host has started the next round", async () => {
  vi.useFakeTimers();
  try {
    const ctx = createTestContext({ generate: vi.fn() });
    const app = buildApp(ctx);
    const cookie = cookieFor(ctx, "solo");
    const created = await app.request("/api/games?mode=quick", {
      method: "POST",
      headers: { cookie },
    });
    const { id } = (await created.json()) as { id: string };
    const start = "/api/games/" + id + "/rounds/start";
    const bot = (await ctx.gameStore.loadGame(id)).lobby.players[1];
    const first = await app.request(start, json(cookie, { activePlayer: bot }));
    const roundId = first.headers.get("Location")?.split("/").pop();
    if (!roundId) throw new Error("Missing round id");
    await ctx.service.run(id, new PhaseTimeout(roundId, "prompt"));
    await vi.advanceTimersByTimeAsync(1);
    const second = await app.request(start, json(cookie, { activePlayer: "solo" }));
    expect(second.status).toBe(201);
    await vi.advanceTimersByTimeAsync(10000);
    const current = (await ctx.gameStore.loadGame(id)).currentRound?.state;
    expect(current?.id).not.toBe(roundId);
    expect(current?.phase).toBe("prompt");
    expect(current?.originalPrompt).toBeUndefined();
    expect(ctx.logger.error).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("distinguishes whole words from unrelated prefixes in sample prompts", async () => {
  const generator = new SampleGenerator(0);
  expect(relevance("lighthouse", scenes[2].keywords)).toBe(0);
  expect(await generator.generate("A lighthouse")).toBe("/samples/coast.svg");
  expect(await generator.generate("Northern lights")).toBe("/samples/cabin.svg");
  expect(await generator.generate("Two balloons")).toBe("/samples/desert.svg");
  expect(await generator.generate("Moonlit mountains")).toBe("/samples/lake.svg");
});
