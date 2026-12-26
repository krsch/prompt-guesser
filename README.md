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

### Multiplayer browser test

Start the local app without an OpenAI key. The frontend uses a bundled sample illustration for the local server’s placeholder URL. In a separate terminal with Python Playwright and Chromium installed, run:

```bash
python tests/browser_round.py
```

Set `CHROMIUM` to a system Chromium executable if you do not use Playwright’s bundled browser. The test uses four isolated guest sessions against `http://localhost:8787` (override with `GAME_URL`). It creates a room, plays a round, verifies the reveal, exercises leave and kick, and starts another round. It also checks HTTP fallback, reconnection, clock skew, browser history, guest switching and expired sessions. GitHub Actions builds the frontend and runs the browser test separately after `pnpm run ci`.
