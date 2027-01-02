# Prompt Guesser — Game Design Document v0.1

## Overview

**Prompt Guesser** is an online, turn-based party game for 4–6 players.  
The game is played across multiple rounds. In each round, one player (the **Prompt Giver**) secretly writes a text prompt used to generate an image.  
Other players (the **Guessers**) then try to deceive one another by writing fake prompts and later guessing which one was the real one.

A **room** keeps its invitation link across **matches**. A match ends with final standings. All players tied for the highest total win.

This document specifies the v0.1 playtest rules agreed in [#36](https://github.com/krsch/prompt-guesser/issues/36). The [implementation plan](#8-implementation-plan) tracks the changes still needed in the running app.

---

## 1. Roles

- **Prompt Giver** – the player who writes the real prompt that will be used to generate the image.
- **Guessers** – all other players in the round. They submit fake prompts and later guess which one was real.

---

## 2. From lobby to rematch

The host plays under the same rules and deadlines as everyone else. Only the host controls match progression. The host can choose the number of **whole rotations**, starting at one, and cannot choose the Prompt Giver.

| Room phase              | Trigger                                                                 | What happens                                                                |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Lobby                   | Host selects **Start game** with 4–6 joined players, including the host | Freeze the roster, shuffle once, set every total to zero and start round 1. |
| Playing                 | The current round ends                                                  | Enter **reveal** with the result, round points and updated standings.       |
| Reveal with rounds left | Host selects **Next round**                                             | Start the displayed next Prompt Giver’s turn.                               |
| Last reveal             | Host selects **Show final results**                                     | Enter **finished** and show the standings and all winners.                  |
| Finished                | Host selects **Return to lobby**                                        | Clear the match and reopen roster changes in the same room.                 |

Each player, including a bot occupying a seat, gives one prompt per rotation. Repeat the same shuffled order every rotation. Four players and two rotations means eight rounds. An order of A, B, C, D produces A, B, C, D, A, B, C, D. Every turn counts, including a skipped one.

Joining, leaving, kicking and adding bots are lobby actions only. A disconnected player keeps their seat. A participant returning with the same session resumes the existing seat without issuing another join. No number of disconnections ends the match.

---

## 3. Round Structure

Each round consists of five **steps**:

### Step 1 — Prompt Creation

- The **Prompt Giver** secretly writes a text prompt.
- This prompt will be used to generate an image.
- If the Prompt Giver fails to submit a prompt before the timer expires, the round is **skipped**.

### Step 2 — Image Generation

- Accepting the prompt starts the `generating` phase. The prompt deadline no longer applies. The original remains private and guesses are closed.
- Generation has a separate 120-second default deadline (`generatingDurationMs`). Failure or timeout skips the round. Late results are ignored.
- Once complete, the image is shown to all players and the decoy timer starts.

### Step 3 — Decoy submission

Compare the original and each submission using Unicode NFC, full Unicode case folding, removal of all Unicode punctuation, then whitespace collapse and trimming. Reject empty keys. For example, “well-known” matches “wellknown”. Similar meanings alone never match.

A match earns one correct guess, acknowledged privately. The guesser cannot vote, but can still submit one decoy before the same deadline. Their credit survives a timeout. Each guesser has one incorrect submission slot. Retries preserve the first accepted text and credit. Equal decoys share one option with all authors and the first accepted spelling. The original keeps its exact spelling.

### Step 4 — Voting

When everyone has supplied a decoy or time runs out, check for unanimous independent matches first. Otherwise, skip voting if there are fewer than two distinct decoys. Skipped ballots record no votes.

For other rounds, combine the original and one option per decoy group. The server sorts by comparison key in UTF-16 code unit order and assigns zero-based indices. Each browser randomizes the display order once per round and sends the selected server index. Everyone except the Prompt Giver and independent matchers can vote once, even without a decoy. Players cannot vote for a decoy they helped write. Reveal when all eligible votes arrive or the voting timer expires.

### Step 5 — Reveal and scoring

For a scored round, reveal the original, all authors, independent matches, actual votes and scores together. Count every guesser on the round roster. An independent match or a vote for the original is correct. Apply the first matching row once. Missing votes earn zero base points.

| Outcome                                                | Prompt Giver | Each correct guesser | Each incorrect voter |
| ------------------------------------------------------ | -----------: | -------------------: | -------------------: |
| Prompt timeout, image failure or image timeout         |            0 |                    0 |                    0 |
| Everyone correct                                       |            0 |                    2 |                    — |
| Voting skipped for zero or one decoy                   |            3 |                    3 |                    — |
| Everyone voted incorrectly, nobody missing             |            0 |                    — |                    2 |
| Mixed results or any missing votes, including no votes |            3 |                    3 |                    0 |

In voting rounds, each author also gets the votes for their decoy divided by its author count, rounded up. This bonus survives a missing vote or independent match. When voting is skipped for a sole decoy, each author gets one extra point, so an independent matcher who wrote it gets four. Unanimous independent matches earn only two each regardless of replacements.

### Local round API

Under `/api/games/:gameId/rounds/:id`, POST to `prompt` or `decoy` with a JSON `prompt`, or to `vote` with a zero-based `promptIndex`. The session cookie identifies the player. The server uses the authenticated player ID for submissions and recovery. Keep the cookie when reconnecting. These responses and GET `me` privately return the player's accepted `prompt` (original or decoy), independent `match` text, `matched` flag and `vote` index. Missing values are null.

Finished rounds carry `outcome: "scored"` or `outcome: "skipped"`. A skipped round reports zero scores and a safe reason such as `prompt_timeout`, `image_failure` or `image_timeout`. It has no public prompt, image or ballot. Skipping voting alone still yields a scored round.

Public round snapshots and WebSocket updates share the same projection. During voting, `ballot` contains only ordered index and text pairs. At reveal, `options` includes authors in ballot order if voting occurred. The original belongs to the active player.

---

## 4. Timing and reconnection

| Timed round phase | Default deadline | On expiry                                                     |
| ----------------- | ---------------: | ------------------------------------------------------------- |
| `prompt`          |             45 s | Skip the turn.                                                |
| `generating`      |            120 s | Skip the turn and ignore any late result.                     |
| `guessing`        |             60 s | Resolve accepted submissions, preserving independent matches. |
| `voting`          |             45 s | Score actual votes and independent matches.                   |

**Reveal has no timer.** This applies after a skip, after a recoverable internal failure and after the last round. Show the next Prompt Giver only when another turn remains. Everyone can review the result until the host advances. Guests see a waiting message.

A disconnected host can miss a prompt, decoy or vote. Timed phases continue. At reveal the room waits for that host to reconnect. On reconnect, load the public room snapshot, resume room updates and recover the player's own current-round state through `me`. Discard private responses for a different match or round. Reconnection never resets a deadline or resubmits an action.

## 5. Standings, failures and rematches

Add each round’s points to the running totals exactly once, when the round ends. Distinguish these results at reveal.

- **Scored** includes rounds that bypass voting under the scoring rules.
- **Skipped** covers prompt timeout, image generation failure and generation timeout. Everyone gets zero. Show the safe skip reason and keep the submitted prompt private.
- **Failed** means an internal round error. If the match is intact, consume the turn, leave totals unchanged and show zero round points with a generic error. Do not expose damaged submissions, diagnostics or provider responses. If the match cannot be trusted, stop progression and report an internal error. Never guess an order, turn or score.

The last reveal still shows round points. Only **Show final results** presents the winners. Include every player whose cumulative score equals the maximum, including all players if every total is zero.

**Return to lobby** preserves the room ID, invitation link, host, player IDs, profiles, membership, live connections and room configuration, including image and billing settings. Clear the match ID, frozen order, turn position, totals, current round and its private UI state. Starting again creates a fresh match ID and independently shuffles the then-current roster. The same order can occur by chance.

### Worked example

One rotation, with all vectors in frozen order A, B, C, D. A and B in the last row are guessers.

| Round | Prompt Giver | Result                                 | Round points | Running totals |
| ----- | ------------ | -------------------------------------- | ------------ | -------------- |
| 1     | A            | All three guessers match independently | 0, 2, 2, 2   | 0, 2, 2, 2     |
| 2     | B            | Image generation times out             | 0, 0, 0, 0   | 0, 2, 2, 2     |
| 3     | C            | All three guessers match independently | 2, 2, 0, 2   | 2, 4, 2, 4     |
| 4     | D            | A and B match, C times out, no decoys  | 3, 3, 0, 3   | 5, 7, 2, 7     |

The host selects **Next round** three times, including after B’s skip. The fourth reveal has no next Prompt Giver. **Show final results** declares B and D joint winners with 7 points each. After returning to the same lobby, a rematch starts at round 1 with every score at zero.

## 6. State and commands

The following contract is the target for implementation. The current host-selected `StartNextRound` command and `POST /api/games/:gameId/rounds/start` route must be retired together. No client or bot may start a turn directly.

### Compact state

Keep `GameState.id`, `players`, `lobby` and at most one `currentRound`. Add an optional `match` with these fields.

| Field         | Meaning                                                           |
| ------------- | ----------------------------------------------------------------- |
| `id`          | Fresh match ID scoped to the room                                 |
| `order`       | Frozen permutation of joined player IDs                           |
| `rotations`   | Positive integer copied from the room setting at start, default 1 |
| `roundNumber` | One-based current turn                                            |
| `scores`      | Cumulative points keyed by every frozen player ID                 |
| `finished`    | True only after the host advances from the last reveal            |

Replace the fixed `GameConfig.totalRounds` with `rotations`. Derive `roundCount = order.length * rotations` and the Prompt Giver as `order[(roundNumber - 1) % order.length]`. The next giver is `order[roundNumber % order.length]` when `roundNumber < roundCount`. Round IDs must be unique across matches, for example by combining match ID and round number.

Derive the room phase from validated state. No match and no round means `lobby`. A match requires a current round. A timed round means `playing`. A terminal round means `reveal` until the final advance sets `finished`. Keep the last round through final standings. The round’s own `finished` phase alone never means the match is over. History and archive reads belong to [#38](https://github.com/krsch/prompt-guesser/issues/38).

### Atomic transitions

1. **StartGame** receives the authenticated actor, fresh match ID, permutation, rotations and start time. Generate IDs, timestamps and randomness outside deterministic commands. In the store update, verify host, lobby phase, roster size, positive whole rotations and exact permutation of the current joined IDs. Reject missing, duplicate, extra or stale seats. Set up the match and first prompt phase in one commit.
2. **Finalize a round** inside the existing `GameStore.updateGame` operation. In `runGameCommand`, compare the previous and candidate state before committing. Only a transition of the same match and round from timed to terminal can add points. Validate the score vector, add it once to the previous totals and validate the resulting state. Cover early completion, timeouts and image callbacks through the same rule. A retry observing a terminal round cannot score again.
3. **Recover a round failure** from the last valid match data. Check the roster and host, unique order, rotations, turn bounds, current round identity, expected giver and complete nonnegative integer totals. If these hold, isolate the failed round, retain trusted totals and enter the generic zero-point reveal. If they do not, reject progression without committing speculative repairs. Command rejection alone never consumes a turn.
4. **AdvanceGame** checks host, reveal phase and both expected IDs inside the update. If turns remain, increment once and use the same internal round factory as start. Otherwise set the final flag. Never award points here. Concurrent taps can commit only once because the first changes the round ID or leaves reveal.
5. **ReturnToLobby** checks host, finished phase and expected match ID. Remove only the match and current round. Apply the lobby-only guard at every membership mutation, including bot and bulk roster commands.

## 7. Public API and reactors

Proposed host routes under `/api/games/:gameId` use session middleware for the actor. Each successful call returns the shared public snapshot. Reject client-supplied turn order, roster and active-player overrides.

| POST path          | JSON body                                                     | Command         |
| ------------------ | ------------------------------------------------------------- | --------------- |
| `/start`           | `{}` or `{"rotations":2}` to update the room setting at start | `StartGame`     |
| `/advance`         | `{"matchId":"m1","roundId":"m1-4"}`                           | `AdvanceGame`   |
| `/return-to-lobby` | `{"matchId":"m1"}`                                            | `ReturnToLobby` |

Use 401 for missing authentication, 403 for a non-host, 400 for invalid input and 409 for stale IDs, changed membership or a wrong source phase. On conflict, refresh the snapshot before offering the next action. Bind each button to the IDs displayed when pressed.

Extend `projectVisibleState` for both HTTP and WebSocket `GameStateUpdated` events. Include top-level `phase` and, while a match exists, `match.id`, `order`, `rotations`, `roundNumber`, `roundCount` and cumulative `scores` inside the match object. Display standings by descending score, using frozen order only for stable presentation of ties. Add `match.nextPromptGiver` only at nonfinal reveal and `match.winners` only at finish. Keep round points in `currentRound.state.scores`. Project a failed round as a generic failure with zero points. Preserve the anonymous ballot and private recovery rules from section 3.

Reuse `BroadcastReactor` and `PhaseSchedulerReactor`. Schedule on entry to each timed phase only. Reveal, final standings and lobby schedule nothing. Timers, bot actions and image callbacks must still match the current round ID and expected phase when applied. A late result from an earlier match cannot affect the same numbered turn in a rematch. Broadcasting, reconnecting and future archive writes never update scores or advance play.

## 8. Implementation plan

| Follow-up                                                                                   | Verification                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#47 Core progression and atomic scores](https://github.com/krsch/prompt-guesser/issues/47) | Test invalid and valid roster sizes, malformed permutations, two identical rotations, frozen membership, all completion paths, recoverable failures, corrupt match data and racing finalization or advancement.                                                                             |
| [#48 Authenticated API and broadcasts](https://github.com/krsch/prompt-guesser/issues/48)   | Compare HTTP and WebSocket projections. Reject non-host actions, stale IDs, delayed timers and late images. Advance a fake clock through every deadline during normal, skipped and last reveals and assert unchanged state.                                                                 |
| [#49 Host controls and standings](https://github.com/krsch/prompt-guesser/issues/49)        | Verify guest and host views, Quick Play, pending buttons, next giver, round and cumulative scores, tied winners and private state recovery.                                                                                                                                                 |
| [#50 Four-player integration](https://github.com/krsch/prompt-guesser/issues/50)            | Run the worked example in four browser sessions with controlled time and a local generator. Disconnect the host through a deadline and reveal, reconnect, finish, return to lobby and rematch. Assert retained room settings, fresh IDs, zero totals and rejection of prior-match requests. |

Run `pnpm run ci` for each change and `pnpm test:e2e` for browser and multiplayer flows. Neither the playtest nor these checks requires an archive or paid image provider.
