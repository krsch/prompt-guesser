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

Then open [http://localhost:8787](http://localhost:8787). Use `pnpm run dev` to watch and reload the backend during development. Set `PORT` or `OPENAI_API_KEY` in your environment if needed. A placeholder image generator is used when no OpenAI key is provided.

### Solo practice

After choosing a display name, select **Practice solo** in the lobby and press **Start game**. The first round defaults to a bot writing the prompt. Submit a bluff and vote for the original. The next round defaults to you writing the prompt. You can change the prompt giver before either round.

Practice rooms have one human and three simulated players. The local server picks prompts and decoys from a list written for the bundled illustration, then casts random eligible votes. Practice always uses that illustration and makes no image generation requests, even if an API key is configured. Bots continue taking turns if you refresh. Use **Exit practice** to return to the lobby.

## Contributing

1. Fork the repository and create a feature branch.
2. Install dependencies with `pnpm install` (a `.nvmrc` file is included for easy Node.js 22 selection).
3. Implement your changes, adding or updating documentation as needed.
4. Run `pnpm run ci` to ensure type checks, formatting, lint, and tests pass.
5. Submit a pull request describing your changes and referencing any relevant design docs.

For more background on the game rules, UX goals, and planned architecture, explore the files in [`docs/`](docs/).

### Guest identity in the local backend

`POST /api/session` with `{"playerName":"Alice"}` creates a guest and returns the public profile `{id, name}`. The server sets a separate random token in an HttpOnly, SameSite=Lax cookie with Secure on HTTPS. `GET /api/session` returns the current profile. `DELETE /api/session` signs out. Creating another guest revokes the previous cookie's session. Sessions expire after 30 days and the local server stores them in memory. Losing the cookie or restarting the server ends guest access. A display name cannot recover it.

Use the same cookie to host (`POST /api/games`), join or leave (`POST /api/games/:gameId/lobby/join` or `leave`). These requests need no body. Display names must be unique within the lobby. Game snapshots include a `players` directory keyed by public player ID. Resolve lobby members, round participants and scores through that directory.

Only the host can kick a player (`lobby/kick` with a target `playerId`) or start a round (`rounds/start` with `{}` or an `activePlayer` ID). The server takes the roster from the lobby. The session middleware supplies the acting ID for every player action, including prompt, decoy and vote submissions.

### Multiplayer browser tests

After installing dependencies with pnpm, install Chromium once and run the suite:

```bash
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright runs `pnpm start` to build the frontend and start a temporary server at `http://127.0.0.1:8790` with sample images. It shuts the server down after testing. Set `CHROMIUM` to use a system Chromium executable or `GAME_URL` to target an existing test server running in sample mode.

The TypeScript tests in `tests/e2e` cover a four-player round, reconnection, clock skew, browser history and guest session recovery. GitHub Actions runs them after `pnpm run ci`. On failure, look for screenshots and traces in `test-results/` or the workflow’s `playwright-failures` artifact. Open a trace with `pnpm exec playwright show-trace path/to/trace.zip`.
