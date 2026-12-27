import { api, byId, message, session } from "./shared.js";
const form = byId<HTMLFormElement>("join-form");
const input = byId<HTMLInputElement>("room-code-input");
const status = byId("status-line");
const hosts = ["nav-host", "cta-host"].map((id) => byId<HTMLButtonElement>(id));
const join = byId<HTMLButtonElement>("submit");
const practice = byId<HTMLButtonElement>("practice");
function busy(value: boolean): void {
  for (const button of [...hosts, join, practice]) button.disabled = value;
}
async function enter(mode: "host" | "practice" | "join"): Promise<void> {
  if (join.disabled) return;
  const code = input.value.trim();
  if (mode === "join" && !code) {
    status.textContent = "Enter a room code.";
    return;
  }
  busy(true);
  try {
    const game = await api<{ id: string }>(
      mode === "join"
        ? "/games/" + encodeURIComponent(code) + "/lobby/join"
        : mode === "practice"
          ? "/games?mode=practice"
          : "/games",
      {},
    );
    location.assign("/game/" + encodeURIComponent(game.id));
  } catch (error) {
    status.textContent = message(error);
    busy(false);
  }
}
for (const button of hosts) button.onclick = (): Promise<void> => enter("host");
practice.onclick = (): Promise<void> => enter("practice");
form.onsubmit = (event): void => {
  event.preventDefault();
  void enter("join");
};
input.value = new URL(location.href).searchParams.get("room") ?? "";
if (input.value) status.textContent = "You’ve been invited. Join when ready.";
byId<HTMLAnchorElement>("new-guest").onclick = (event): void => {
  event.preventDefault();
  const next =
    "/lobby" +
    (input.value.trim() ? "?room=" + encodeURIComponent(input.value.trim()) : "");
  location.assign("/login?next=" + encodeURIComponent(next));
};
function restore(): void {
  busy(true);
  void session()
    .then((player) => {
      if (!player) return;
      byId<HTMLInputElement>("display-name").value = player.name;
      busy(false);
    })
    .catch((error) => {
      status.textContent = message(error) + " Reload to retry.";
    });
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) restore();
});
restore();
