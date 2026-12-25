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

The lobby starts with a free offline landscape. To generate images, the host chooses **Connect OpenRouter**, authorizes the game in the browser, then selects a model before creating a room. Set a spending limit in OpenRouter. Every round sends the active player's prompt to the selected provider and spends the host's credits. Guests need no provider account. Per-image prices are starting estimates when available. Resolution and input costs may increase the charge.

The local backend keeps the OAuth key in memory for the guest session. Disconnecting stops future requests for those rooms. Revoke the key in OpenRouter to invalidate it there too. After one successful generation, **Replay** reuses the last image for every round of a new room without another request. A server restart clears sessions and replay images.

Optional `OPENAI_API_KEY` makes server-billed OpenAI generation available to all hosts. Only enable this on a trusted server.

### Image tests

`pnpm test` and CI use mocked responses. For one paid smoke test, set `OPENROUTER_TEST_KEY` in your shell to a separate, spending-limited key and run `pnpm test:live`. The default is `sourceful/riverflow-v2-fast`. Override with `OPENROUTER_TEST_MODEL`. The check skips generation with an error if the model is unavailable, pricing is missing, or any listed output image rate uses units other than images or exceeds $0.05 per image. This price check cannot guarantee the final charge.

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
