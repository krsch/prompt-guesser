import { Hono } from "hono";
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";

import { generateImage } from "../src/adapters/OpenRouter.js";
import { RoomImages } from "../src/images.js";
import { createSessionStore } from "../src/session.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("connects a host via PKCE, bills only their selected model and allows offline replay", async () => {
  const app = new Hono();
  const store = createSessionStore();
  const host = store.create({ id: "h", name: "Host" });
  const guest = store.create({ id: "g", name: "Guest" });
  const images = new RoomImages(store);
  images.attach(app);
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
          { id: "test/fast", architecture: { input_modalities: ["text"] } },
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
  expect(await images.generate("offline", { gameId: "demo" })).toBe(
    "/api/images/sample.svg",
  );
  const redirect = new URL((await request("/connect")).headers.get("location") ?? "");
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
    connected: true,
    replay: false,
    openai: false,
    models: ["test/fast"],
  });
  expect(await (await request("/price?model=test%2Ffast")).json()).toEqual({
    from: 0.02,
  });
  expect(images.bind("room", guest, "test/fast")).toBe(false);
  expect(images.bind("room", host, "test/edit")).toBe(false);
  expect(images.bind("room", host, "test/fast")).toBe(true);
  const image = await images.generate("lake", { gameId: "room" });
  expect(image).toBe("data:image/webp;base64,YWJj");
  expect(mock).toHaveBeenLastCalledWith(
    "https://openrouter.ai/api/v1/images",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer secret" }),
      body: JSON.stringify({
        model: "test/fast",
        prompt: "lake",
        response_format: "b64_json",
      }),
    }),
  );
  expect(images.bind("again", host, "replay")).toBe(true);
  await request("/account", "DELETE");
  expect(await images.generate("lake", { gameId: "again" })).toBe(image);
  await expect(images.generate("lake", { gameId: "room" })).rejects.toThrow(
    "disconnected",
  );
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
