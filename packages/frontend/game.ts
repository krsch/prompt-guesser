import type { VisibleGameState } from "../../src/mvcc/visibility.js";

import { button, heading, node, picture, renderRound, type Mine } from "./phases.js";
import { results } from "./results.js";
import { api, byId, message, session } from "./shared.js";

const code = decodeURIComponent(location.pathname.split("/")[2] ?? "");
const path = "/games/" + encodeURIComponent(code);
const status = byId("status-line");
const errorBox = byId("error");
const invite = location.origin + "/lobby?room=" + encodeURIComponent(code);
byId("room-code").textContent = code;
function copy(id: string, value: string): void {
  byId(id).onclick = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = "Copied to clipboard.";
    } catch {
      status.textContent = "Copy manually: " + value;
    }
  };
}
copy("copy-room", code);
copy("invite", invite);
function report(error: unknown): void {
  errorBox.hidden = false;
  errorBox.replaceChildren(
    node("span", message(error)),
    button("Reload", () => location.reload()),
  );
}

function room(self: string): void {
  let latest: VisibleGameState | undefined;
  let version = 0;
  let countdown: number | undefined;
  const timer = byId("timer");
  function setTimer(deadline?: number): void {
    window.clearInterval(countdown);
    timer.hidden = deadline === undefined;
    if (deadline === undefined) return;
    const tick = (): void => {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      timer.textContent = remaining > 0 ? remaining + "s left" : "Time’s up";
      if (remaining <= 0) window.clearInterval(countdown);
    };
    countdown = window.setInterval(tick, 250);
    tick();
  }
  const roster = byId("player-list");
  const controls = byId("controls");
  const actions = byId("actions");
  const leave = byId("leave");
  const select = node("select");
  select.id = "giver";
  async function command(
    route: string,
    body: object,
    trigger: HTMLButtonElement,
  ): Promise<void> {
    const before = latest;
    trigger.disabled = true;
    errorBox.hidden = true;
    try {
      const state = await api<VisibleGameState>(path + route, body);
      if (route === "/lobby/leave") {
        location.replace("/lobby");
        return;
      }
      if (latest === before) update(state);
    } catch (error) {
      report(error);
      trigger.disabled = false;
    }
  }
  function update(game: VisibleGameState): void {
    const previous = latest?.lobby.players.includes(self)
      ? latest.currentRound?.state
      : undefined;
    if (latest && !latest.lobby.players.includes(self)) status.replaceChildren();
    latest = game;
    const { lobby } = game;
    const name = (id: string): string => game.players[id]?.name ?? "Unknown";
    const round = game.currentRound?.state;
    const host = self === lobby.host;
    const between = !round || round.phase === "finished" || round.phase === "failed";
    const member = lobby.players.includes(self);
    byId("board").hidden = !member;
    if (!member) {
      version++;
      setTimer();
      status.replaceChildren(
        node("span", "You’re not in this room. "),
        button("Go to lobby", () => location.assign(invite)),
      );
      return;
    }
    const result = round?.outcome === "scored" ? results(round) : null;
    byId("roster-title").textContent = result
      ? "Round scores"
      : "Players · " + lobby.players.length;
    roster.replaceChildren();
    const scoredIds =
      result && round
        ? [...round.players].sort(
            (a, b) => (round.scores?.[b] ?? 0) - (round.scores?.[a] ?? 0),
          )
        : lobby.players;
    const ids = new Set([...scoredIds, ...lobby.players]);
    for (const id of ids) {
      const scored = result && round?.players.includes(id);
      const item = node("li", "", "player");
      const info = node("div");
      const roles = [
        id === lobby.host ? "Host" : "",
        id === round?.activePlayer ? "Prompt giver" : "",
        round && !round.players.includes(id) ? "Next round" : "",
      ];
      info.append(
        node("strong", name(id) + (id === self ? " (you)" : "")),
        node(
          "div",
          scored
            ? result.reason(id) + (lobby.players.includes(id) ? "" : " · Left room")
            : roles.filter(Boolean).join(" · "),
          "player__status",
        ),
      );
      item.append(info);
      if (scored) item.append(node("strong", "+" + round?.scores?.[id]));
      roster.append(item);
    }
    leave.replaceChildren();
    controls.replaceChildren();
    if (between) {
      if (!host) {
        const exit = button(
          "Leave room",
          () => command("/lobby/leave", {}, exit),
          "ghost",
        );
        leave.append(exit);
      } else {
        const selected = select.value;
        select.replaceChildren(...lobby.players.map((id) => new Option(name(id), id)));
        if (lobby.players.includes(selected)) select.value = selected;
        const label = node("label", "Prompt giver", "field");
        label.append(select);
        const start = button(
          round ? "Next round" : "Start game",
          () => command("/rounds/start", { activePlayer: select.value }, start),
          "primary",
        );
        start.disabled = lobby.players.length < 3;
        controls.append(label, start);
        if (start.disabled)
          controls.append(
            node(
              "p",
              "Need " +
                (3 - lobby.players.length) +
                " more to start. Invite friends with the link above.",
            ),
          );
        const manage = node("details");
        manage.append(node("summary", "Manage players"));
        for (const id of lobby.players.filter((id) => id !== self)) {
          const kick = button(
            "Kick " + name(id),
            () => {
              if (confirm("Remove " + name(id) + " from this room?"))
                void command("/lobby/kick", { playerId: id }, kick);
            },
            "ghost",
          );
          manage.append(kick);
        }
        if (lobby.players.length > 1) leave.append(manage);
      }
    }
    if (!round) {
      heading(
        "Lobby",
        host ? "Gather your friends" : "Waiting for " + name(lobby.host),
        host
          ? "Choose who writes the first secret prompt. Best with 4–6 players."
          : "The host will start the round. You’ll write a prompt or try to fool the others.",
      );
      return;
    }
    // Roster updates should never replace a player's draft or pending submission.
    if (previous?.id === round.id && previous.phase === round.phase) return;
    const current = ++version;
    errorBox.hidden = true;
    setTimer(
      round.promptStartedAt === undefined
        ? undefined
        : round.promptStartedAt + lobby.config.promptDurationMs,
    );
    picture(round.imageUrl);
    const endpoint = path + "/rounds/" + encodeURIComponent(round.id);
    const show = (mine: Mine | null): void => {
      if (current !== version) return;
      renderRound(round, self, name, mine, async (action, body) => {
        errorBox.hidden = true;
        try {
          show(await api<Mine>(endpoint + "/" + action, body));
        } catch (error) {
          if (current === version) report(error);
        }
      });
    };
    actions.replaceChildren();
    if (!between && round.players.includes(self)) {
      heading("Round", "Loading your turn…", "");
      void api<Mine>(endpoint + "/me")
        .then(show)
        .catch((error) => {
          if (current === version) report(error);
        });
    } else show(null);
  }
  async function refresh(): Promise<void> {
    const before = latest;
    const snapshot = await api<VisibleGameState>(path);
    if (before === latest) update(snapshot);
  }
  const socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/ws/" +
      encodeURIComponent(code),
  );
  // Subscribe before fetching to avoid missing a phase change during connection.
  socket.onopen = (): void => {
    status.textContent = "";
    void refresh().catch(report);
  };
  socket.onmessage = (event): void => {
    const data = JSON.parse(event.data);
    if (data.type === "GameStateUpdated") update(data.state);
  };
  socket.onclose = (): void => report(new Error("Live updates disconnected."));
}
void session()
  .then((player) => {
    if (player) room(player.id);
  })
  .catch(report);
