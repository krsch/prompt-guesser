import { displayBallot, type BallotEntry } from "./ballot.js";
import {
  ApiError,
  api,
  copyRoomCode,
  requireSessionOrRedirect,
  setRoomCode,
} from "./shared.js";

declare global {
  interface Window {
    copyRoom: () => Promise<void>;
  }
}

const statusLine = document.getElementById("status-line");
const playerList = document.getElementById("player-list");
const leaderLine = document.getElementById("leader");
const roundLabel = document.getElementById("round-label");
const phaseLabel = document.getElementById("phase-label");
const phaseTitle = document.getElementById("phase-title");
const phaseDescription = document.getElementById("phase-description");
const submissionsList = document.getElementById("submissions");
const phaseImage = document.getElementById("phase-image");
const timerCount = document.getElementById("timer-count");
const timerFill = document.getElementById("timer-fill");
const latencyLine = document.getElementById("latency");
const errorPanel = document.getElementById("error-panel");
const errorText = document.getElementById("error-text");
const backToLobby = document.getElementById("back-to-lobby");
const retryLoad = document.getElementById("retry-load");
let updates: WebSocket | undefined;
let renderVersion = 0;
let currentGameId: string | null = null;

init();

function init(): void {
  const id = getGameIdFromPath();
  if (!id) {
    window.location.replace("/lobby");
    return;
  }
  currentGameId = id;
  setRoomCode(id);
  void bootstrap(id);
  window.copyRoom = copyRoom;

  if (backToLobby) {
    backToLobby.addEventListener("click", () => {
      window.location.replace("/lobby");
    });
  }

  if (retryLoad) {
    retryLoad.addEventListener("click", () => {
      if (!currentGameId) return;
      void bootstrap(currentGameId);
    });
  }
}

async function bootstrap(gameId: string): Promise<void> {
  const session = await requireSessionOrRedirect(window.location.pathname);
  if (!session) return;
  hideError();

  try {
    const game = await api(`/games/${encodeURIComponent(gameId)}`);
    renderGame(game, session.id);
    updates?.close();
    const socket = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${encodeURIComponent(gameId)}`,
    );
    updates = socket;
    // A phase may have changed between the initial snapshot and subscription.
    socket.onopen = async (): Promise<void> => {
      const version = renderVersion;
      try {
        const latest = await api(`/games/${encodeURIComponent(gameId)}`);
        if (
          socket === updates &&
          renderVersion === version &&
          JSON.stringify(game) !== JSON.stringify(latest)
        )
          renderGame(latest, session.id);
      } catch {
        if (socket === updates) setStatus("Could not refresh the game. Reload to retry.");
      }
    };
    socket.onclose = (): void => {
      if (socket === updates)
        setStatus("Live updates disconnected. Reload to reconnect.");
    };
    socket.onmessage = (event): void => {
      const update = JSON.parse(event.data);
      if (socket === updates && update.type === "GameStateUpdated")
        renderGame(update.state, session.id);
    };
    hideError();
    setStatus(`Joined as ${session.name}.`);
  } catch (error) {
    const apiError = error as ApiError | Error;
    if (apiError instanceof ApiError) {
      const detail = apiError.body?.error?.message ?? apiError.message;
      if (apiError.status === 404) {
        showError(
          `Game not found (${apiError.status}). ${
            detail || "Check the room code and try again."
          }`,
        );
        return;
      }
      showError(`Could not load game (${apiError.status}): ${detail}`);
      return;
    }
    showError(`Could not load game: ${apiError.message}`);
  }
}

interface VisibleRound {
  readonly id: string;
  readonly phase: string;
  readonly outcome?: "scored" | "skipped";
  readonly reason?: "prompt_timeout" | "image_failure" | "image_timeout";
  readonly activePlayer: string;
  readonly imageUrl?: string;
  readonly players: readonly string[];
  readonly ballot?: readonly BallotEntry[];
  readonly scores?: Readonly<Record<string, number>>;
  readonly prompts?: Readonly<Record<string, string>>;
}
function renderGame(
  visible: {
    readonly id: string;
    readonly currentRound?: { readonly state: VisibleRound };
    readonly lobby: { readonly players: readonly string[] };
    readonly players: Readonly<Record<string, { readonly name: string }>>;
  },
  self: string,
): void {
  const round = visible.currentRound?.state;
  renderPlayers(
    visible.lobby.players.map((id) => ({
      id,
      name: visible.players[id]?.name ?? "Unknown player",
      points: round?.scores?.[id] ?? 0,
    })),
    self,
  );
  const version = ++renderVersion;
  renderPhase();
  if (round?.phase === "generating" || round?.outcome === "skipped") {
    const skipped = round.outcome === "skipped";
    const label = skipped ? "Round skipped" : "Generating image";
    if (phaseLabel) phaseLabel.textContent = skipped ? "Finished" : "Image generation";
    if (phaseTitle) phaseTitle.textContent = label;
    const reasons = {
      prompt_timeout: "The prompt deadline passed.",
      image_failure: "The image could not be generated.",
      image_timeout: "Image generation timed out.",
    };
    if (phaseDescription)
      phaseDescription.textContent = round.reason
        ? reasons[round.reason] + " No points awarded."
        : "The prompt is in. Decoy submissions open when the image is ready.";
    const tag = phaseImage?.querySelector(".image-shell__tag");
    const placeholder = phaseImage?.querySelector(".image-shell__placeholder");
    if (tag) tag.textContent = label;
    if (placeholder)
      placeholder.textContent = skipped ? "No image this round." : "Creating the image…";
    submissionsList?.replaceChildren();
  } else if (round?.phase === "guessing") {
    if (phaseLabel) phaseLabel.textContent = "Guessing";
    if (phaseTitle) phaseTitle.textContent = "Decoy submissions";
    if (phaseDescription) phaseDescription.textContent = "Waiting for decoys.";
    renderRoundImage(round, "Guessing");
    submissionsList?.replaceChildren();
  } else if (round?.phase === "voting" && round.ballot) {
    void renderVoting(visible.id, round, round.ballot, self, version).catch((error) => {
      if (version === renderVersion) setStatus(error.message);
    });
  } else if (round?.phase === "finished") {
    if (phaseLabel) phaseLabel.textContent = "Finished";
    if (phaseTitle) phaseTitle.textContent = "Original prompt";
    if (phaseDescription)
      phaseDescription.textContent =
        round.prompts?.[round.activePlayer] ?? "Round complete";
    submissionsList?.replaceChildren();
  }
  renderTimer(0, 0);
}

function renderPlayers(
  players: readonly {
    readonly id: string;
    readonly name: string;
    readonly points: number;
  }[],
  self: string,
): void {
  if (!playerList) return;
  playerList.innerHTML = "";
  if (players.length === 0) {
    const empty = document.createElement("li");
    empty.className = "player";
    empty.innerHTML = `
      <div>
        <div class="player__name">Waiting for players…</div>
        <div class="player__status">Share the room code to invite friends.</div>
      </div>
    `;
    playerList.appendChild(empty);
    if (leaderLine) leaderLine.textContent = "No players yet";
    return;
  }

  players
    .slice()
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    .forEach((player) => {
      const item = document.createElement("li");
      item.className = "player";
      const isYou = player.id === self;
      item.innerHTML = `
        <span aria-hidden="true">🔹</span>
        <div>
          <div class="player__name"></div>
          <div class="player__status">In lobby</div>
        </div>
        <strong>${player.points} pts</strong>
      `;
      const label = item.querySelector(".player__name");
      if (label) label.textContent = player.name + (isYou ? " (you)" : "");
      playerList.appendChild(item);
    });

  const leader = players.reduce((best, player) =>
    player.points > best.points ? player : best,
  );
  if (leaderLine) leaderLine.textContent = `${leader.name} · ${leader.points} pts`;
  if (roundLabel) roundLabel.textContent = "Round 1";
}

function renderRoundImage(round: VisibleRound, label: string): void {
  const placeholder = phaseImage?.querySelector(".image-shell__placeholder");
  if (placeholder && round.imageUrl) {
    const image = document.createElement("img");
    image.src = round.imageUrl;
    image.alt = "Generated image for this round";
    image.style.maxWidth = "100%";
    placeholder.replaceChildren(image);
  }
  const tag = phaseImage?.querySelector(".image-shell__tag");
  if (tag) tag.textContent = label;
}

async function renderVoting(
  gameId: string,
  round: VisibleRound,
  entries: readonly BallotEntry[],
  self: string,
  version: number,
): Promise<void> {
  if (!submissionsList) return;
  const path = `/games/${encodeURIComponent(gameId)}/rounds/${encodeURIComponent(round.id)}`;
  const choices = displayBallot(
    entries,
    `ballot:${gameId}:${round.id}:${self}`,
    sessionStorage,
  );
  if (phaseLabel) phaseLabel.textContent = "Voting";
  if (phaseTitle) phaseTitle.textContent = "Which prompt created this image?";
  if (phaseDescription) phaseDescription.textContent = "Waiting for votes.";
  renderRoundImage(round, "Voting");
  submissionsList.replaceChildren();
  const eligible = round.players.includes(self) && self !== round.activePlayer;
  const mine = eligible ? await api(path + "/me") : null;
  if (version !== renderVersion) return;
  const canVote = mine && !mine.matched && mine.vote === null;
  if (phaseDescription)
    phaseDescription.textContent = canVote
      ? "Choose one prompt. You cannot vote for your own decoy."
      : mine?.vote != null
        ? "Vote recorded."
        : "Waiting for votes.";
  const buttons: HTMLButtonElement[] = choices.map((entry) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary full";
    button.disabled = !canVote;
    button.textContent = entry.text + (mine?.vote === entry.index ? " ✓" : "");
    button.onclick = async (): Promise<void> => {
      for (const other of buttons) other.disabled = true;
      try {
        await api(path + "/vote", {
          method: "POST",
          body: JSON.stringify({ promptIndex: entry.index }),
        });
        if (version !== renderVersion) return;
        button.textContent = entry.text + " ✓";
        if (phaseDescription) phaseDescription.textContent = "Vote recorded.";
      } catch (error) {
        if (version !== renderVersion) return;
        for (const other of buttons) other.disabled = false;
        if (phaseDescription) phaseDescription.textContent = (error as Error).message;
      }
    };
    row.append(button);
    submissionsList.append(row);
    return button;
  });
}

function renderPhase(): void {
  if (phaseLabel) phaseLabel.textContent = "Waiting";
  if (phaseTitle) phaseTitle.textContent = "Lobby";
  if (phaseDescription)
    phaseDescription.textContent = "Waiting for host to start a round.";
  if (phaseImage) {
    const tag = phaseImage.querySelector(".image-shell__tag");
    const placeholder = phaseImage.querySelector(".image-shell__placeholder");
    if (tag) tag.textContent = "Waiting";
    if (placeholder) placeholder.textContent = "No image yet. Stay tuned.";
  }
  if (submissionsList) {
    submissionsList.innerHTML = "";
    const empty = document.createElement("li");
    empty.className = "submission__placeholder";
    empty.textContent = "Submissions will appear here once the round starts.";
    submissionsList.appendChild(empty);
  }
}

function renderTimer(remaining: number, duration: number): void {
  const safeDuration = duration || 1;
  const ratio = Math.max(0, Math.min(remaining / safeDuration, 1));
  if (timerCount) timerCount.textContent = `${remaining}s`;
  if (timerFill) (timerFill as HTMLElement).style.transform = `scaleX(${ratio})`;
  if (latencyLine) latencyLine.textContent = "—";
}

function getGameIdFromPath(): string {
  const path = window.location.pathname;
  const parts = path.split("/").filter(Boolean);
  return parts[1] ?? "";
}

function setStatus(message: string): void {
  if (statusLine) statusLine.textContent = message;
}

function showError(message: string): void {
  setStatus(message);
  if (errorText) errorText.textContent = message;
  if (errorPanel) errorPanel.hidden = false;
}

function hideError(): void {
  if (errorPanel) errorPanel.hidden = true;
}

async function copyRoom(): Promise<void> {
  try {
    await copyRoomCode();
    setStatus("Room code copied.");
  } catch (error) {
    setStatus((error as Error)?.message ?? "Clipboard unavailable.");
  }
}
