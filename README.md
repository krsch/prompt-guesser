# Prompt Guesser

Prompt Guesser is an online, turn-based party game for 4–6 players where everyone tries to mislead their friends with clever text prompts. One player secretly writes the real prompt that generated an image while the rest submit decoys and later guess which prompt was genuine. Points are awarded for deceiving others and for spotting the truth, and the player with the highest score after several rounds wins.

## Project status

The codebase is now centered on the MVCC game core in [`src/mvcc`](src/mvcc) with a local backend in [`packages/backend-local`](packages/backend-local). Shared config/ports live in [`src/domain`](src/domain), and the [`docs`](docs) folder contains the design notes and migration plan.

## Getting started

Use Node.js 22.13 or later in the 22.x series (see `.nvmrc`) and the pnpm version pinned in `package.json`. With Corepack installed, run the following from the repository root.

```bash
corepack enable
pnpm install --frozen-lockfile
```

Run the full check suite (type-check, lint, format check, tests) with:

```bash
pnpm run ci
```

### Running tests

Automated tests are powered by [Vitest](https://vitest.dev/). Run the suite locally with:

```bash
pnpm test
```

For watch mode during development:

```bash
pnpm run test:watch
```

To generate a coverage report (text output plus HTML in `coverage/`):

```bash
pnpm run test:coverage
```

### Running the full app (backend + frontend)

Run the local backend (serves the static frontend from `packages/frontend/`) with:

```bash
pnpm run start
```

Then open [http://localhost:8787](http://localhost:8787). Use `pnpm run dev` to watch and reload the backend during development. Set `PORT` to change the listening port.

### Room images

The lobby starts with free local illustrations. To generate images, the host chooses **Connect OpenRouter**, authorizes the game in the browser, then selects a model before creating a room. Set a spending limit in OpenRouter. Every round sends the active player's prompt to the selected provider and spends the selected account’s credits. Guests need no provider account. Per-image prices are starting estimates when available. Resolution and input costs may increase the charge.

The room stores its image settings in `lobby.config.imageGeneration`. The local backend keeps OAuth credentials in memory for the host’s guest session. Personal billing uses the host’s current connection. Disconnecting stops generation in their personal rooms until they reconnect. Revoke the key in OpenRouter to invalidate it there too. After one successful generation, **Replay** reuses the last image for every round of a new room without another request. A server restart clears sessions and replay images.

Optional `OPENAI_API_KEY` makes server-billed OpenAI generation available to all hosts. Only enable this on a trusted server.

For generated images, **Image settings** accepts a shared style instruction of up to 500 characters. The server prepends it to each prompt. Scoring still compares the original prompt alone. OpenRouter models show the aspect ratios and resolutions advertised in the catalog. These choices can change the final charge. **Save preferred model** stars the model on this browser, while new visits still default to free local images.

During generation, the timer shows elapsed time. A skipped round shows a short explanation without exposing the secret prompt or raw provider response.

### Server billing for private development

Set `OPENROUTER_API_KEY` in the backend environment before starting the server. In the lobby, choose **OpenRouter billing → Server account**, then choose an image model. Quick Play and regular rooms both default to local illustrations. The server option appears only when a key is configured. No OpenRouter sign-in is needed for this mode.

**Every host who can reach the server can spend this key’s credits.** Use a dedicated, spending-limited key only in a trusted environment. Keep the key out of the repository, browser and startup arguments. Never use the live test key as an implicit fallback.

A room's `openRouterBilling` setting defaults to `personal`. Selecting `server` explicitly bills that account for OpenRouter images and optional bot vision. Rooms never switch accounts automatically. Direct OpenAI generation still uses its separate server key.

### Cloud Preview

Set `CODEX_PREVIEW_HOST` to the hosted preview hostname so OAuth returns to the public HTTPS callback. When the runtime requires an outbound proxy, launch Node with its managed HTTPS proxy and CA certificate settings. The preview launcher may omit them even when terminal requests work. OAuth requires no shared key. For server billing, configure a Personal HTTP secret named `OPENROUTER_API_KEY` scoped to `openrouter.ai` and apply it to the current environment. The backend must inherit the placeholder and use the managed proxy. If the automatic launcher strips the placeholder, start the server from the configured environment with proxy support enabled. Do not paste the key into the launcher.

### Image tests

`pnpm test` and CI use mocked responses. For one paid smoke test, set `OPENROUTER_TEST_KEY` in your shell to a separate, spending-limited key and run `pnpm test:live`. The default is `sourceful/riverflow-v2-fast`. Override with `OPENROUTER_TEST_MODEL`. The check skips generation with an error if the model is unavailable, pricing is missing, or any listed output image rate uses units other than images or exceeds $0.05 per image. This price check cannot guarantee the final charge.

### Playing with bots

Choose **Quick play with bots** to host a regular room with three simulated players. Pick the prompt giver and press **Start game**. In any room the host can use **Add bot** or **Manage players** before or between rounds. The server accepts bot additions up to six total seats. Human guests can join by invitation or room code as usual. After each round, the game suggests the previous seat in the roster as the next prompt giver. The host can override this choice.

Bots have a server-assigned flag. They use the same commands and deadlines as human players and continue playing when you reload. They take a few seconds to write and vote. When a bot independently matches the original, it tries another decoy and keeps its match credit. Shared decoys and skipped votes follow the normal scoring rules.

Both room modes use the host’s selected image rules. Local mode chooses a bundled illustration by keyword. Try a moonlit lake, balloons over a desert, a snowy cabin or a lighthouse.

After selecting an OpenRouter account and choosing a generated image or replay, the host can enable bot vision. This sends the round image to Gemini 2.5 Flash Lite through OpenRouter once per round with bot guessers, billed to the selected OpenRouter account. Bots use the returned captions to write decoys and weight votes. The request excludes the original prompt, player submissions and ballot. Local illustrations always use bundled captions. If vision fails, bots fall back to local play.

For local testing, set `SAMPLE_IMAGE_DELAY_MS` to control the simulated generation delay (default 3000). Set `BOT_MISS_RATE` to a probability from 0 to 1 (default 0) to simulate missed actions. A missed action waits for the usual deadline. These settings apply at server startup.

## Contributing

1. Fork the repository and create a feature branch.
2. Install dependencies with `pnpm install` (a `.nvmrc` file is included for easy Node.js 22 selection).
3. Implement your changes, adding or updating documentation as needed.
4. Run `pnpm run ci` to ensure type checks, formatting, lint, and tests pass.
5. Submit a pull request describing your changes and referencing any relevant design docs.

For more background on the game rules, UX goals, and planned architecture, explore the files in [`docs/`](docs/).

### Guest identity in the local backend

`POST /api/session` with `{"playerName":"Alice"}` creates a guest and returns the public profile `{id, name}`. The server sets a separate random token in an HttpOnly, SameSite=Lax cookie with Secure on HTTPS. `GET /api/session` returns the current profile. `DELETE /api/session` signs out. Creating another guest revokes the previous cookie's session. Sessions expire after 30 days and the local server stores them in memory. Losing the cookie or restarting the server ends guest access. A display name cannot recover it.

Use the same cookie to host (`POST /api/games`), join or leave (`POST /api/games/:gameId/lobby/join` or `leave`). These requests need no body. When creating a room, optionally send `{"imageModel":"sourceful/riverflow-v2-fast"}` to choose a model from the connected host’s catalog. Display names must be unique within the lobby. Game snapshots include a `players` directory keyed by public player ID. Resolve lobby members, round participants and scores through that directory.

Only the host can kick a player (`lobby/kick` with a target `playerId`) or start a round (`rounds/start` with `{}` or an `activePlayer` ID). The server takes the roster from the lobby. The session middleware supplies the acting ID for every player action, including prompt, decoy and vote submissions.

### Multiplayer browser tests

After installing dependencies with pnpm, install Chromium once and run the suite:

```bash
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright builds the frontend and starts a temporary server with repeatable bot choices and minimum delays at `http://127.0.0.1:8790` with sample images. It shuts the server down after testing. Set `CHROMIUM` to use a system Chromium executable or `GAME_URL` to target an existing test server running in sample mode.

The TypeScript tests in `tests/e2e` cover a four-player round, mixed rooms with bots, reconnection, clock skew, browser history and guest session recovery. GitHub Actions runs them after `pnpm run ci`. On failure, look for screenshots and traces in `test-results/` or the workflow’s `playwright-failures` artifact. Open a trace with `pnpm exec playwright show-trace path/to/trace.zip`.
