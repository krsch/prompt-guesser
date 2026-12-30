import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";

import {
  describeImage,
  generateImage,
  models,
  pricing,
} from "../src/adapters/OpenRouter.js";
import { createBackendApp } from "../src/app.js";
import { BotReactor } from "../src/bots.js";
import type { ImageGenerationOptions } from "../src/core.js";
import { ImageGeneratorRouter, type ImageProviders } from "../src/images.js";
import { OpenRouterAccounts } from "../src/OpenRouterAccounts.js";
import { SampleGenerator } from "../src/samples.js";
import { createTestContext } from "./support/testContext.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("connects a host via PKCE, bills only their selected model and allows offline replay", async () => {
  const ctx = createTestContext();
  const store = ctx.sessionStore;
  const host = store.create({ id: "h", name: "Host" });
  const guest = store.create({ id: "g", name: "Guest" });
  const images: ImageProviders = {
    accounts: new OpenRouterAccounts(store),
    sample: new SampleGenerator(0),
    previous: new WeakMap(),
    openai: undefined,
  };
  const app = createBackendApp({ ...ctx, defaultConfig: ctx.config, images, port: 9999 });
  const createRoom = async (
    imageModel: string,
    session = host,
    settings: object = {},
  ): Promise<Response> =>
    app.request("/api/games", {
      method: "POST",
      headers: { Cookie: "pg-session=" + session.id, "Content-Type": "application/json" },
      body: JSON.stringify({ imageModel, ...settings }),
    });
  const loadOptions = async (
    model: string,
    settings: object = {},
  ): Promise<ImageGenerationOptions> => {
    const response = await createRoom(model, host, settings);
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const { lobby } = await ctx.gameStore.loadGame(id);
    return { host: lobby.host, config: lobby.config.imageGeneration };
  };
  const generator = new ImageGeneratorRouter(images);
  const request = (path: string, method = "GET", session = host): Promise<Response> =>
    Promise.resolve(
      app.request("/api/images" + path, {
        method,
        headers: { Cookie: "pg-session=" + session.id },
      }),
    );
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ key: "secret" }))
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            id: "test/fast",
            supported_parameters: {
              aspect_ratio: { values: ["16:9"] },
              resolution: { values: ["1K"] },
            },
            architecture: { input_modalities: ["text"] },
          },
          { id: "test/edit", architecture: { input_modalities: ["image"] } },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        endpoints: [
          { pricing: [{ unit: "image", billable: "output_image", cost_usd: 0.02 }] },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ data: [{ b64_json: "YWJj", media_type: "image/webp" }] }),
    );
  vi.stubGlobal("fetch", mock);
  expect(await generator.generate("A lighthouse", await loadOptions("mock"))).toBe(
    "/samples/coast.svg",
  );
  vi.stubEnv("CODEX_PREVIEW_HOST", "example.test");
  const redirect = new URL((await request("/connect")).headers.get("location") ?? "");
  expect(redirect.searchParams.get("callback_url")).toBe(
    "https://example.test/api/images/callback",
  );
  expect(redirect.origin).toBe("https://openrouter.ai");
  expect(
    (await request("/callback?code=a", "GET", guest)).headers.get("location"),
  ).toContain("failed");
  expect((await request("/callback?code=a")).headers.get("location")).toBe("/lobby");
  const verifier = JSON.parse(mock.mock.calls[0]?.[1].body).code_verifier;
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    redirect.searchParams.get("code_challenge"),
  );
  expect(await (await request("")).json()).toEqual({
    serverAvailable: false,
    connected: true,
    replay: false,
    openai: false,
    models: ["test/fast"],
    capabilities: [{ id: "test/fast", aspectRatios: ["16:9"], resolutions: ["1K"] }],
  });
  expect(await (await request("/price?model=test%2Ffast")).json()).toEqual({
    from: 0.02,
  });
  expect((await createRoom("test/fast", guest)).status).toBe(400);
  expect((await createRoom("test/edit")).status).toBe(400);
  expect((await createRoom("test/fast", host, { aspectRatio: "3:2" })).status).toBe(400);
  expect(
    (await createRoom("test/fast", host, { systemPrompt: "a".repeat(501) })).status,
  ).toBe(400);
  const settings = {
    systemPrompt: "Paint in oils",
    aspectRatio: "16:9",
    resolution: "1K",
  };
  const options = await loadOptions("test/fast", settings);
  expect(options).toEqual({
    host: "h",
    config: { provider: "openrouter", model: "test/fast", ...settings },
  });
  await expect(
    generator.generate("lake", { ...options, host: guest.playerId }),
  ).rejects.toThrow("disconnected");
  const image = await new ImageGeneratorRouter(images).generate("lake", options);
  expect(image).toBe("data:image/webp;base64,YWJj");
  expect(mock).toHaveBeenLastCalledWith(
    "https://openrouter.ai/api/v1/images",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer secret" }),
      body: JSON.stringify({
        model: "test/fast",
        prompt: "Paint in oils\n\nlake",
        response_format: "b64_json",
        aspect_ratio: "16:9",
        resolution: "1K",
      }),
    }),
  );
  const replay = await loadOptions("replay");
  images.previous.delete(host);
  await request("/account", "DELETE");
  expect(await generator.generate("lake", replay)).toBe(image);
  await expect(generator.generate("lake", options)).rejects.toThrow("disconnected");
  expect(mock).toHaveBeenCalledTimes(4);
});

it("uses the host’s current credentials across rounds and stops on logout", async () => {
  const { sessionStore } = createTestContext();
  const host = sessionStore.create({ id: "host", name: "Host" });
  const accounts = new OpenRouterAccounts(sessionStore);
  const generator = new ImageGeneratorRouter({
    accounts,
    sample: new SampleGenerator(0),
    previous: new WeakMap(),
    openai: undefined,
  });
  const options: ImageGenerationOptions = {
    host: host.playerId,
    config: { provider: "openrouter", model: "test/fast" },
  };
  const mock = vi.fn();
  vi.stubGlobal("fetch", mock);
  for (const key of ["first", "second"]) {
    mock
      .mockResolvedValueOnce(Response.json({ key }))
      .mockResolvedValueOnce(
        Response.json({ data: [{ url: "https://example.com/image.png" }] }),
      );
    accounts.connect(host, "https://example.com/callback");
    await accounts.complete(host, "code");
    await generator.generate("lake", options);
    expect(mock).toHaveBeenLastCalledWith(
      "https://openrouter.ai/api/v1/images",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer " + key }),
      }),
    );
  }
  sessionStore.revoke(host.id);
  await expect(generator.generate("lake", options)).rejects.toThrow("disconnected");
  expect(mock).toHaveBeenCalledTimes(4);
});

it("fails without retrying a paid request", async () => {
  const mock = vi
    .fn()
    .mockResolvedValue(new Response("Insufficient funds", { status: 402 }));
  vi.stubGlobal("fetch", mock);
  await expect(generateImage("test", "test/fast", "lake")).rejects.toThrow("402");
  expect(mock).toHaveBeenCalledTimes(1);
});

it("keeps catalog IDs intact and encodes each pricing URL segment", async () => {
  const id = "studio+lab/art #1?x%";
  const mock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: [{ id, architecture: { input_modalities: ["text"] } }],
      }),
    )
    .mockResolvedValueOnce(Response.json({ endpoints: [] }));
  vi.stubGlobal("fetch", mock);
  expect(await models("key")).toEqual([id]);
  await pricing("key", id);
  expect(mock.mock.calls[1]?.[0]).toBe(
    "https://openrouter.ai/api/v1/images/models/studio%2Blab/art%20%231%3Fx%25/endpoints",
  );
  expect(await pricing("key", "studio/../art")).toEqual([]);
  expect(mock).toHaveBeenCalledTimes(2);
});

it.each(["enabled", "disabled", "unavailable", "server"])(
  "plays Quick Play with vision %s",
  async (mode) => {
    vi.useFakeTimers();
    try {
      const image = "data:image/png;base64,YWJj";
      const describe = vi.fn(async (host: string, url: string) =>
        describeImage("vision-key", url),
      );
      const ctx = createTestContext(
        { generate: async () => image },
        new BotReactor(0, () => 0, undefined, describe),
      );
      const host = ctx.sessionStore.create({ id: "solo", name: "Solo" });
      const accounts = new OpenRouterAccounts(ctx.sessionStore, "server-key");
      const images: ImageProviders = {
        accounts,
        previous: new WeakMap(),
        sample: new SampleGenerator(0),
        openai: undefined,
      };
      const app = createBackendApp({
        ...ctx,
        defaultConfig: ctx.config,
        images,
        port: 9999,
      });
      const request = async (path: string, body: object): Promise<Response> =>
        app.request(path, {
          method: "POST",
          headers: {
            Cookie: "pg-session=" + host.id,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
      const billing = mode === "server" ? "server" : "personal";
      const room = {
        imageModel: "test/fast",
        botVision: mode !== "disabled",
        openRouterBilling: billing,
      };
      expect((await request("/api/games?mode=quick", room)).status).toBe(400);
      const mock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ key: "secret" }))
        .mockResolvedValueOnce(
          Response.json({
            data: [{ id: "test/fast", architecture: { input_modalities: ["text"] } }],
          }),
        )
        .mockResolvedValueOnce(
          mode === "unavailable"
            ? new Response(null, { status: 402 })
            : Response.json({
                choices: [
                  {
                    message: {
                      content: "1. Green dragon flying\n2. A castle in the clouds",
                    },
                  },
                ],
              }),
        );
      vi.stubGlobal("fetch", mock);
      accounts.connect(host, "https://example.com/callback");
      await accounts.complete(host, "code");
      await accounts.catalog(host, billing);
      const created = await request("/api/games?mode=quick", room);
      const { id } = (await created.json()) as { id: string };
      const path = "/api/games/" + id + "/rounds/";
      const start = await request(path + "start", { activePlayer: host.playerId });
      const location = start.headers.get("Location");
      expect(location).toBeTruthy();
      await request(location + "/prompt", { prompt: "Private prompt" });
      await vi.advanceTimersByTimeAsync(6000);
      const round = (await ctx.gameStore.loadGame(id)).currentRound?.state;
      expect(round?.decoys).toHaveLength(3);
      expect(describe).toHaveBeenCalledTimes(mode === "disabled" ? 0 : 1);
      if (mode !== "disabled") {
        expect(describe).toHaveBeenCalledWith("solo", image, billing);
        const body = mock.mock.calls[2]?.[1].body;
        expect(body).toContain(image);
        expect(body).not.toContain("Private prompt");
      }
      if (mode === "enabled")
        expect(round?.decoys.map((d) => d.text)).toEqual(
          Array(3).fill("Green dragon flying"),
        );
      await vi.advanceTimersByTimeAsync(10000);
      expect(mock).toHaveBeenCalledTimes(mode === "disabled" ? 2 : 3);
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([
  [400, "content_policy_violation", "image_moderation"],
  [400, "bad aspect ratio", "image_settings"],
  [401, "invalid key", "image_auth"],
  [402, "no credits", "image_credits"],
  [429, "rate limited", "image_rate_limit"],
  [503, "offline", "image_unavailable"],
  [504, "timeout", "image_timeout"],
] as const)(
  "classifies HTTP %i (%s) without exposing provider text",
  async (status, body, reason) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(body + " secret prompt", { status })),
    );
    await expect(
      generateImage("token", "test/model", "secret prompt"),
    ).rejects.toMatchObject({ reason, message: "Image provider HTTP " + status });
  },
);

it("uses only the selected account for server-funded images and pricing", async () => {
  const ctx = createTestContext();
  const host = ctx.sessionStore.create({ id: "h", name: "Host" });
  const accounts = new OpenRouterAccounts(ctx.sessionStore, "private-server-key");
  const images: ImageProviders = {
    accounts,
    previous: new WeakMap(),
    sample: new SampleGenerator(0),
    openai: undefined,
  };
  const app = createBackendApp({ ...ctx, defaultConfig: ctx.config, images, port: 9999 });
  const headers = { Cookie: "pg-session=" + host.id, "Content-Type": "application/json" };
  const create = (billing?: string): Promise<Response> =>
    Promise.resolve(
      app.request("/api/games", {
        method: "POST",
        headers,
        body: JSON.stringify({
          imageModel: "test/fast",
          openRouterBilling: billing,
          botVision: true,
        }),
      }),
    );
  const mock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: [{ id: "test/fast", architecture: { input_modalities: ["text"] } }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        endpoints: [
          { pricing: [{ billable: "output_image", unit: "image", cost_usd: 0.01 }] },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ data: [{ b64_json: "YWJj" }] }))
    .mockResolvedValueOnce(Response.json({ key: "personal-key" }))
    .mockResolvedValueOnce(Response.json({ data: [{ b64_json: "ZGVm" }] }));
  vi.stubGlobal("fetch", mock);
  const status = await (await app.request("/api/images", { headers })).json();
  expect(status).toMatchObject({ serverAvailable: true, connected: false, models: [] });
  expect(mock).not.toHaveBeenCalled();
  const catalog = await (
    await app.request("/api/images?billing=server", { headers })
  ).json();
  expect(catalog).toMatchObject({ connected: false, models: ["test/fast"] });
  expect(JSON.stringify(catalog)).not.toContain("private-server-key");
  expect((await create()).status).toBe(400);
  expect((await create("unknown")).status).toBe(400);
  const price = await app.request("/api/images/price?billing=server&model=test%2Ffast", {
    headers,
  });
  expect(await price.json()).toEqual({ from: 0.01 });
  const res = await create("server");
  expect(res.status).toBe(201);
  const game = (await res.json()) as { id: string };
  expect(JSON.stringify(game)).not.toContain("private-server-key");
  const { lobby } = await ctx.gameStore.loadGame(game.id);
  expect(lobby.config).toMatchObject({ openRouterBilling: "server", botVision: true });
  const generator = new ImageGeneratorRouter(images);
  const options = {
    host: host.playerId,
    config: lobby.config.imageGeneration,
    openRouterBilling: lobby.config.openRouterBilling,
  };
  await expect(
    generator.generate("test", { ...options, openRouterBilling: "personal" }),
  ).rejects.toThrow("disconnected");
  await generator.generate("test", options);
  accounts.connect(host, "https://example.com/callback");
  await accounts.complete(host, "code");
  await generator.generate("test", options);
  for (const index of [0, 1, 2, 4])
    expect(mock.mock.calls[index]?.[1].headers.Authorization).toBe(
      "Bearer private-server-key",
    );
  expect(accounts.get(host.playerId)?.key).toBe("personal-key");
});
