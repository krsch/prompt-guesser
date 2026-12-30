import { sValidator } from "@hono/standard-validator";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { Hono } from "hono";
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { randomUUID } from "node:crypto";
import {
  boolean,
  picklist,
  trim,
  minLength,
  maxLength,
  number,
  object,
  optional,
  pipe,
  string,
} from "valibot";

import { asDomainError } from "@prompt-guesser/core/mvcc/errors.js";
import { privateRound } from "@prompt-guesser/core/mvcc/visibility.js";

import type { PublishedEvent } from "./adapters/WebSocketBus.js";
import { AddBot, newBot } from "./bots.js";
import {
  JoinLobby,
  KickLobbyPlayer,
  LeaveLobby,
  StartNextRound,
  SubmitDecoy,
  SubmitPrompt,
  SubmitVote,
  type GameConfig,
  type GameId,
  type RoundId,
  type GameStore,
  projectVisibleState,
  type Logger,
  type MessageBus,
  type GameService,
} from "./core.js";
import { attachImageRoutes } from "./imageRoutes.js";
import { selectImageConfig, type ImageProviders } from "./images.js";
import { loginGuest, logout, requireSession, type SessionStore } from "./session.js";

const MAX_JSON_BYTES = 64 * 1024;

export interface EventBus extends MessageBus {
  waitFor(
    predicate: (payload: PublishedEvent) => boolean,
    timeoutMs?: number,
  ): Promise<PublishedEvent>;
}

export interface CreateBackendAppOptions {
  readonly images?: ImageProviders;
  readonly port: number;
  readonly gameStore: GameStore;
  readonly bus: EventBus;
  readonly defaultConfig: GameConfig;
  readonly logger: Logger;
  readonly service: GameService;
  readonly sessionStore: SessionStore;
}

export function createBackendApp({
  port,
  gameStore,
  bus: _bus,
  defaultConfig,
  logger,
  service,
  sessionStore,
  images,
}: CreateBackendAppOptions): Hono {
  const app = new Hono();
  const playerSchema = object({
    playerId: pipe(string(), minLength(1)),
  }) satisfies StandardSchemaV1;
  const auth = requireSession(sessionStore);
  const roomSchema = object({
    openRouterBilling: optional(picklist(["personal", "server"]), "personal"),
    botVision: optional(boolean(), false),
    systemPrompt: optional(pipe(string(), trim(), maxLength(500))),
    aspectRatio: optional(pipe(string(), minLength(1), maxLength(32))),
    resolution: optional(pipe(string(), minLength(1), maxLength(32))),
    imageModel: optional(pipe(string(), minLength(1))),
  }) satisfies StandardSchemaV1;
  const startRoundSchema = object({
    activePlayer: optional(pipe(string(), minLength(1))),
  }) satisfies StandardSchemaV1;

  const promptSchema = object({
    prompt: pipe(string(), minLength(1)),
  }) satisfies StandardSchemaV1;

  const voteSchema = object({
    promptIndex: number(),
  }) satisfies StandardSchemaV1;
  const sessionSchema = object({
    playerName: pipe(string(), trim(), minLength(1)),
  }) satisfies StandardSchemaV1;
  const gameParamsSchema = object({
    gameId: pipe(string(), minLength(1)),
  }) satisfies StandardSchemaV1;
  const roundParamsSchema = object({
    gameId: pipe(string(), minLength(1)),
    id: pipe(string(), minLength(1)),
  }) satisfies StandardSchemaV1;

  app.use("*", requestContextMiddleware(logger));
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_JSON_BYTES,
      onError: (c) =>
        c.json(
          formatError("Payload too large", "payload_too_large", getRequestId(c)),
          413,
        ),
    }),
  );
  app.use("/api/*", async (c: Context, next: Next): Promise<Response> => {
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Access-Control-Allow-Headers", "Content-Type");
    c.header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
    if (c.req.method === "OPTIONS") {
      return c.json({ ok: true });
    }
    await next();
    return c.res;
  });

  if (images) attachImageRoutes(app, sessionStore, images);
  app.get("/api/health", (c: Context) =>
    c.json({ ok: true, timestamp: Date.now(), config: { port } }),
  );

  app.post(
    "/api/session",
    sValidator("json", sessionSchema, handleValidationFailure),
    async (c) => {
      const { playerName } = c.req.valid("json");
      c.header("Cache-Control", "no-store");
      return c.json(loginGuest(c, sessionStore, playerName), 201);
    },
  );

  app.get("/api/session", auth, (c) => {
    c.header("X-Server-Time", String(Date.now()));
    return c.json(sessionStore.player(c.get("playerId")));
  });
  app.delete("/api/session", (c) => {
    logout(c, sessionStore);
    return c.body(null, 204);
  });

  app.post(
    "/api/games",
    auth,
    sValidator("json", roomSchema, handleValidationFailure),
    async (c) => {
      const {
        imageModel,
        botVision,
        systemPrompt,
        aspectRatio,
        resolution,
        openRouterBilling,
      } = c.req.valid("json");
      if (openRouterBilling === "server" && !images?.accounts.serverAvailable)
        return c.json({ error: { message: "Server billing is unavailable." } }, 400);
      const host = sessionStore.player(c.get("playerId"));
      const gameId = createGameId();
      let roster = [host];
      if (c.req.query("mode") === "quick") {
        for (let i = 0; i < 3; i++) roster = [...roster, newBot(roster)];
      }

      const settings = {
        ...(systemPrompt ? { systemPrompt } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(resolution ? { resolution } : {}),
      };
      if (!imageModel && Object.keys(settings).length)
        return c.json({ error: { message: "Choose an image model first." } }, 400);
      const imageGeneration =
        imageModel === undefined
          ? defaultConfig.imageGeneration
          : images &&
            selectImageConfig(
              images,
              c.get("session"),
              imageModel,
              settings,
              openRouterBilling,
            );
      if (
        botVision &&
        (!images?.accounts.get(host.id, openRouterBilling) ||
          imageGeneration?.provider === "mock")
      )
        return c.json(
          {
            error: {
              message: "Connect OpenRouter and choose a generated image for bot vision.",
            },
          },
          400,
        );
      if (!imageGeneration)
        return c.json(
          { error: { message: "Check your connection, model and image settings." } },
          400,
        );

      try {
        await gameStore.createGame({
          id: gameId,
          players: Object.fromEntries(roster.map((player) => [player.id, player])),
          lobby: {
            host: host.id,
            players: roster.map((player) => player.id),
            config: { ...defaultConfig, imageGeneration, botVision, openRouterBilling },
          },
        });

        const visible = projectVisibleState(await gameStore.loadGame(gameId));
        return c.newResponse(JSON.stringify(visible), {
          status: 201,
          headers: {
            "content-type": "application/json",
            Location: `/api/games/${gameId}`,
          },
        });
      } catch (error) {
        return respondWithMappedError(c, error, logger, { action: "create_lobby" });
      }
    },
  );

  app.get(
    "/api/games/:gameId",
    sValidator("param", gameParamsSchema, handleValidationFailure),
    async (c) => {
      const { gameId } = c.req.valid("param");
      try {
        const game = await gameStore.loadGame(gameId as GameId);
        c.header("Cache-Control", "no-store");
        return c.json(projectVisibleState(game));
      } catch (error) {
        logger.error?.("Failed to load lobby", { error });
        return c.json(formatError("Lobby not found", "not_found"), 404);
      }
    },
  );

  app.post(
    "/api/games/:gameId/lobby/join",
    auth,
    sValidator("param", gameParamsSchema, handleValidationFailure),

    async (c) => {
      const { gameId } = c.req.valid("param");
      const playerId = c.get("playerId");

      try {
        await service.run(gameId as GameId, new JoinLobby(sessionStore.player(playerId)));
        const visible = projectVisibleState(await gameStore.loadGame(gameId));
        return c.json(visible);
      } catch (error) {
        return respondWithMappedError(c, error, logger, { action: "join_lobby" });
      }
    },
  );

  app.post(
    "/api/games/:gameId/lobby/leave",
    auth,
    sValidator("param", gameParamsSchema, handleValidationFailure),

    async (c) => {
      const { gameId } = c.req.valid("param");
      const playerId = c.get("playerId");

      try {
        await service.run(gameId as GameId, new LeaveLobby(playerId));
        const visible = projectVisibleState(await gameStore.loadGame(gameId));
        return c.json(visible);
      } catch (error) {
        return respondWithMappedError(c, error, logger, { action: "leave_lobby" });
      }
    },
  );

  app.post(
    "/api/games/:gameId/lobby/bot",
    auth,
    sValidator("param", gameParamsSchema, handleValidationFailure),
    async (c) => {
      const { gameId } = c.req.valid("param");
      try {
        await service.run(gameId, new AddBot(c.get("playerId")));
        return c.json(projectVisibleState(await gameStore.loadGame(gameId)));
      } catch (error) {
        return respondWithMappedError(c, error, logger, { action: "add_bot" });
      }
    },
  );

  app.post(
    "/api/games/:gameId/lobby/kick",
    auth,
    sValidator("param", gameParamsSchema, handleValidationFailure),
    sValidator("json", playerSchema, handleValidationFailure),
    async (c) => {
      const { gameId } = c.req.valid("param");
      const { playerId } = c.req.valid("json");

      try {
        await service.run(
          gameId as GameId,
          new KickLobbyPlayer(c.get("playerId"), playerId),
        );
        const visible = projectVisibleState(await gameStore.loadGame(gameId));
        return c.json(visible);
      } catch (error) {
        return respondWithMappedError(c, error, logger, { action: "kick_lobby_player" });
      }
    },
  );

  app.post(
    "/api/games/:gameId/rounds/start",
    auth,
    sValidator("param", gameParamsSchema, handleValidationFailure),
    sValidator("json", startRoundSchema, handleValidationFailure),
    async (c) => {
      const { gameId } = c.req.valid("param");
      const payload = c.req.valid("json");
      const actor = c.get("playerId");
      const activePlayer = payload.activePlayer ?? actor;
      const now = Date.now();
      const roundId = `round-${now}` as RoundId;

      try {
        await service.run(
          gameId as GameId,
          new StartNextRound(actor, roundId, activePlayer, now),
        );
        const visible = projectVisibleState(await gameStore.loadGame(gameId));
        return c.newResponse(JSON.stringify(visible), {
          status: 201,
          headers: {
            "content-type": "application/json",
            Location: `/api/games/${gameId}/rounds/${roundId}`,
          },
        });
      } catch (error) {
        if (error instanceof Error && /not found/i.test(error.message)) {
          logger.warn?.("Attempted to start round for missing game", { gameId });
          return c.json(formatError("Game not found", "not_found", getRequestId(c)), 404);
        }
        return respondWithMappedError(c, error, logger, { action: "start_round" });
      }
    },
  );

  app.get(
    "/api/games/:gameId/rounds/:id",
    sValidator("param", roundParamsSchema, handleValidationFailure),
    async (c) => {
      const { gameId, id } = c.req.valid("param");
      const roundId = id as RoundId;
      try {
        const game = await gameStore.loadGame(gameId as GameId);
        const current = game.currentRound;
        if (!current || current.id !== roundId) {
          return c.json(
            formatError("Round not found", "not_found", getRequestId(c)),
            404,
          );
        }
        const visible = projectVisibleState(game).currentRound?.state;
        if (!visible) {
          return c.json(
            formatError("Round not found", "not_found", getRequestId(c)),
            404,
          );
        }
        c.header("Cache-Control", "no-store");
        return c.json(visible);
      } catch (error) {
        logger.error?.("Failed to load round", { roundId, error });
        return c.json(formatError("Round not found", "not_found", getRequestId(c)), 404);
      }
    },
  );

  async function privateResponse(
    c: Context,
    gameId: GameId,
    id: RoundId,
    playerId: string,
  ): Promise<Response> {
    const round = (await gameStore.loadGame(gameId)).currentRound?.state;
    if (!round || round.id !== id)
      return c.json(formatError("Round not found", "not_found"), 404);
    if (!round.players.includes(playerId))
      return c.json(formatError("Not a round participant", "forbidden"), 403);
    return c.json({ ok: true, ...privateRound(round, playerId) });
  }

  app.get(
    "/api/games/:gameId/rounds/:id/me",
    auth,
    sValidator("param", roundParamsSchema, handleValidationFailure),
    async (c) => {
      const { gameId, id } = c.req.valid("param");
      try {
        return await privateResponse(c, gameId, id, c.get("playerId"));
      } catch (error) {
        return respondWithMappedError(c, error, logger, {
          action: "private_round",
          roundId: id,
        });
      }
    },
  );

  app.post(
    "/api/games/:gameId/rounds/:id/prompt",
    auth,
    sValidator("param", roundParamsSchema, handleValidationFailure),
    sValidator("json", promptSchema, handleValidationFailure),
    async (c) => {
      const { gameId, id } = c.req.valid("param");
      const roundId = id as RoundId;
      const playerId = c.get("playerId");
      const { prompt } = c.req.valid("json");

      const command = new SubmitPrompt(roundId, playerId, prompt);

      try {
        await service.run(gameId as GameId, command);
        return await privateResponse(c, gameId, roundId, playerId);
      } catch (error) {
        return respondWithMappedError(c, error, logger, {
          action: "submit_prompt",
          roundId,
        });
      }
    },
  );

  app.post(
    "/api/games/:gameId/rounds/:id/decoy",
    auth,
    sValidator("param", roundParamsSchema, handleValidationFailure),
    sValidator("json", promptSchema, handleValidationFailure),
    async (c) => {
      const { gameId, id } = c.req.valid("param");
      const roundId = id as RoundId;
      const playerId = c.get("playerId");
      const { prompt } = c.req.valid("json");

      const command = new SubmitDecoy(roundId, playerId, prompt);

      try {
        await service.run(gameId as GameId, command);
        return await privateResponse(c, gameId, roundId, playerId);
      } catch (error) {
        return respondWithMappedError(c, error, logger, {
          action: "submit_decoy",
          roundId,
        });
      }
    },
  );

  app.post(
    "/api/games/:gameId/rounds/:id/vote",
    auth,
    sValidator("param", roundParamsSchema, handleValidationFailure),
    sValidator("json", voteSchema, handleValidationFailure),
    async (c) => {
      const { gameId, id } = c.req.valid("param");
      const roundId = id as RoundId;
      const playerId = c.get("playerId");
      const { promptIndex } = c.req.valid("json");

      const command = new SubmitVote(roundId, playerId, promptIndex);

      try {
        await service.run(gameId as GameId, command);
        return await privateResponse(c, gameId, roundId, playerId);
      } catch (error) {
        return respondWithMappedError(c, error, logger, {
          action: "submit_vote",
          roundId,
        });
      }
    },
  );

  return app;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}

function formatError(
  error: unknown,
  code = "invalid_request",
  requestId?: string,
): {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId?: string;
  };
} {
  const shaped = { code, message: getErrorMessage(error) };
  return requestId ? { error: { ...shaped, requestId } } : { error: shaped };
}

function createGameId(): GameId {
  return `game-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` as GameId;
}

function getRequestId(c: Context): string | undefined {
  return (c.get("requestId" as never) as string | undefined) ?? undefined;
}

function requestContextMiddleware(logger: Logger) {
  return async (c: Context, next: Next): Promise<Response> => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    c.set("requestId", requestId);

    try {
      await next();
    } catch (error) {
      logger.error("request.failed", {
        requestId,
        method: c.req.method,
        path: c.req.path,
        error,
      });
      return c.json(
        formatError("Internal server error", "internal_error", requestId),
        500,
      );
    } finally {
      const durationMs = Date.now() - startedAt;
      const status = c.res?.status ?? 500;
      logger.info("request.completed", {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status,
        durationMs,
      });
    }

    return c.res;
  };
}

function formatStandardIssues(issues: readonly StandardSchemaV1.Issue[]): string {
  if (!issues.length) return "Invalid request body";
  const issue = issues[0];
  if (!issue) return "Invalid request body";
  const path = issue.path
    ?.map((segment) => {
      const key = typeof segment === "object" && "key" in segment ? segment.key : segment;
      return typeof key === "symbol" ? "" : String(key);
    })
    .filter((value) => value.length > 0)
    .join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

function handleValidationFailure(
  result: {
    readonly success: boolean;
    readonly error?: readonly StandardSchemaV1.Issue[];
  },
  c: Context,
): Response | undefined {
  if (!result.success && result.error) {
    return c.json(
      formatError(
        formatStandardIssues(result.error),
        "invalid_request",
        c.get("requestId"),
      ),
      400,
    );
  }
  return undefined;
}

// Explicit game creation is required; no auto-create helpers here.

type ErrorStatus = 400 | 404 | 409 | 500;

function mapErrorToHttp(error: unknown): {
  readonly status: ErrorStatus;
  readonly code: string;
} {
  const domain = asDomainError(error);
  if (domain) {
    if (domain.code === "not_found") return { status: 404, code: domain.code };
    if (domain.code === "conflict")
      return { status: 409 as ErrorStatus, code: domain.code };
    if (domain.code === "invalid_request") return { status: 400, code: domain.code };
    return { status: 500, code: domain.code };
  }
  return { status: 500, code: "internal_error" };
}

function respondWithMappedError(
  c: Context,
  error: unknown,
  logger: Logger,
  meta?: Record<string, unknown>,
): Response {
  const requestId = getRequestId(c);
  const { status, code } = mapErrorToHttp(error);
  const logMeta = {
    ...meta,
    error,
    requestId,
    status,
    path: c.req.path,
    method: c.req.method,
  };
  if (status >= 500) {
    logger.error?.("request.error", logMeta);
  } else {
    logger.warn?.("request.error", logMeta);
  }
  return c.json(formatError(error, code, requestId), status);
}
