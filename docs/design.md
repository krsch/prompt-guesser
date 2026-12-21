# Prompt Guesser — Game Design Document v0.1

## Overview

**Prompt Guesser** is an online, turn-based party game for 4–6 players.  
The game is played across multiple rounds. In each round, one player (the **Prompt Giver**) secretly writes a text prompt used to generate an image.  
Other players (the **Guessers**) then try to deceive one another by writing fake prompts and later guessing which one was the real one.

At the end of the game, the player with the highest total score wins.

---

## 1. Roles

- **Prompt Giver** – the player who writes the real prompt that will be used to generate the image.
- **Guessers** – all other players in the round. They submit fake prompts and later guess which one was real.

---

## 2. Game Setup

- 4–6 players recommended.
- The game proceeds for a set number of rounds (typically equal to the number of players so everyone serves once as Prompt Giver).
- Automatic timeouts ensure rounds progress even if a player is inactive.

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

Reveal the original, all authors, independent matches, actual votes and scores together. Count every guesser on the round roster. An independent match or a vote for the original is correct. Apply the first matching row once. Missing votes earn zero base points.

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

Finished rounds carry `outcome: "scored"` or `outcome: "skipped"`. A skipped round reports zero scores and a reason (`prompt_timeout`, `image_failure` or `image_timeout`). It has no public prompt, image or ballot. Skipping voting alone still yields a scored round.

Public round snapshots and WebSocket updates share the same projection. During voting, `ballot` contains only ordered index and text pairs. At reveal, `options` includes authors in ballot order if voting occurred. The original belongs to the active player.

---

## 4. Round Timing

- Default timers allow 45 seconds for the prompt, 120 seconds for image generation, 60 seconds for decoys and 45 seconds for voting.
- When the timer expires:
  - Missing submissions are ignored.
  - The game automatically progresses to the next step.
- Players cannot pause or delay the flow manually.

---

## 5. Game End and Victory

- The game continues for the chosen number of rounds.
- At the end, all players’ points are totaled.
- The player with the highest total score wins.
- If two or more players have the same highest score, they **share the victory**.

---

## 6. Edge Cases

| Situation                           | Resolution                                    |
| ----------------------------------- | --------------------------------------------- |
| Prompt Giver timeout                | Round skipped                                 |
| Guesser timeout (prompt submission) | No decoy prompt submitted                     |
| Guesser timeout (voting)            | No base points, keep decoy bonus              |
| Image generation failure            | Round skipped                                 |
| Player disconnects                  | Treated as timeout; no action until reconnect |
| Fewer than 3 players remain         | Game automatically ends                       |

---

## 7. Design Principles

- **Automatic progression:** The game never stalls due to player inactivity.
- **Social contract prompts:** Prompt style and phrasing are decided by player norms; no enforcement in code.
- **Unpredictability embraced:** Image generation randomness is part of the experience.
- **Transparency:** All scoring and vote results are visible to players after each round.

---

**End of Document**
