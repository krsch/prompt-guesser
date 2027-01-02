import type { VisibleGameState } from "../../src/mvcc/visibility.js";

import { followRoom } from "./connection.js";
import { button, heading, node, picture, renderRound, type Mine } from "./phases.js";
import { results } from "./results.js";
import { api, byId, message, session, type Session } from "./shared.js";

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

function room({ id: self, now }: Session): void {
  let latest: VisibleGameState | undefined;
  let version = 0;
  let countdown: number | undefined;
  const timer = byId("timer");
  function setTimer(deadline?: number, generatingSince?: number): void {
    byId("generation-wait").hidden = generatingSince === undefined;
    window.clearInterval(countdown);
    if (generatingSince !== undefined) {
      timer.hidden = false;
      const tick = (): void => {
        const seconds = Math.max(0, Math.floor((now() - generatingSince) / 1000));
        timer.textContent = seconds + "s elapsed";
        const tip =
          seconds < 10
            ? "When the picture appears, look for details that could make a bluff convincing."
            : seconds < 30
              ? "Still working. Keep your decoy close to what you see in the picture."
              : "Still waiting for the image provider. You can stay on this page.";
        const label = byId("wait-tip");
        if (label.textContent !== tip) label.textContent = tip;
      };
      tick();
      countdown = window.setInterval(tick, 1000);
      return;
    }
    timer.hidden = deadline === undefined;
    if (deadline === undefined) return;
    const tick = (): void => {
      const remaining = Math.ceil((deadline - now()) / 1000);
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
  let suggestedFor: string | undefined;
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
      if (latest === before) acceptCommand(state);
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
    const name = (id: string): string =>
      (game.players[id]?.name ?? "Unknown") + (game.players[id]?.bot ? " (bot)" : "");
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
    const image = lobby.config.imageGeneration;
    const usesRouter = image.provider === "openrouter" || lobby.config.botVision;
    byId("image-rules").hidden = !("model" in image) && !usesRouter;
    if ("model" in image || usesRouter) {
      const options =
        image.provider === "openrouter" ? [image.aspectRatio, image.resolution] : [];
      byId("room-model").textContent = [
        "model" in image ? image.model : "Replay",
        usesRouter
          ? lobby.config.openRouterBilling === "server"
            ? "Server pays OpenRouter"
            : "Host pays OpenRouter"
          : "",
        ...options,
        lobby.config.botVision ? "Bot vision on" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      byId("room-style").textContent =
        "systemPrompt" in image ? (image.systemPrompt ?? "") : "";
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
        // Rotate backwards so the first quick-play bot hands the next turn to the host.
        // A roster refresh must preserve the host's manual choice.
        if (round && suggestedFor !== round.id) {
          suggestedFor = round.id;
          const index = lobby.players.indexOf(round.activePlayer);
          select.value = index < 0 ? self : (lobby.players.at(index - 1) ?? self);
        } else if (lobby.players.includes(selected)) select.value = selected;
        else if (!selected && !round)
          select.value = lobby.players.find((id) => game.players[id]?.bot) ?? self;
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
                " more to start. Invite friends or add bots below.",
            ),
          );
        const add = button("Add bot", () => command("/lobby/bot", {}, add));
        add.disabled = lobby.players.length >= 6;
        leave.append(add);
        const manage = node("details");
        manage.append(node("summary", "Manage players"));
        for (const id of lobby.players.filter((id) => id !== self)) {
          const kick = button(
            (game.players[id]?.bot ? "Remove " : "Kick ") + name(id),
            () => {
              if (
                game.players[id]?.bot ||
                confirm("Remove " + name(id) + " from this room?")
              )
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
      round.generationStartedAt,
    );
    picture(round.imageUrl, round.imageUrl?.startsWith("/samples/") ?? false);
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
  const acceptCommand = followRoom(path, code, update, byId("connection"));
}
void session()
  .then((player) => {
    if (player) room(player);
  })
  .catch(report);
