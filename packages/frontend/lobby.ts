import { api, byId, message, session } from "./shared.js";
const vision = byId<HTMLInputElement>("bot-vision");
const picker = byId<HTMLSelectElement>("image-model");
const price = byId("image-price");
const disconnect = byId<HTMLButtonElement>("disconnect");
const form = byId<HTMLFormElement>("join-form");
const input = byId<HTMLInputElement>("room-code-input");
const status = byId("status-line");
const hosts = ["nav-host", "cta-host"].map((id) => byId<HTMLButtonElement>(id));
const join = byId<HTMLButtonElement>("submit");
const quick = byId<HTMLButtonElement>("quick");
function busy(value: boolean): void {
  for (const button of [...hosts, join, quick]) button.disabled = value;
}
async function enter(mode: "host" | "quick" | "join"): Promise<void> {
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
        : mode === "quick"
          ? "/games?mode=quick"
          : "/games",
      mode === "join"
        ? {}
        : { imageModel: picker.value, botVision: vision.checked && !vision.disabled },
    );
    location.assign("/game/" + encodeURIComponent(game.id));
  } catch (error) {
    status.textContent = message(error);
    busy(false);
  }
}
for (const button of hosts) button.onclick = (): Promise<void> => enter("host");
quick.onclick = (): Promise<void> => enter("quick");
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
      void loadModels();
    })
    .catch((error) => {
      status.textContent = message(error) + " Reload to retry.";
    });
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) restore();
});
restore();

async function loadModels(): Promise<void> {
  try {
    picker.options.length = 1;
    vision.disabled = true;
    vision.checked = false;
    const status = await api<{
      connected: boolean;
      replay: boolean;
      openai: boolean;
      models: string[];
    }>("/images");
    byId("connect").hidden = status.connected;
    disconnect.hidden = !status.connected;
    byId("vision-setting").hidden = !status.connected;
    if (status.replay)
      picker.add(new Option("Replay last OpenRouter image · free", "replay"));
    if (status.openai) picker.add(new Option("OpenAI · server billed", "openai"));
    for (const model of status.models) picker.add(new Option(model, model));
    if (status.connected && !status.models.length)
      price.textContent =
        "No OpenRouter models available. Refresh to retry or use the offline sample.";
    if (new URLSearchParams(location.search).has("connect"))
      price.textContent = "OpenRouter connection failed. Please try again.";
  } catch {
    price.textContent = "Model list unavailable. Offline play is available.";
  }
}

disconnect.onclick = async (): Promise<void> => {
  try {
    const response = await fetch("/api/images/account", { method: "DELETE" });
    if (!response.ok) throw new Error("Disconnect failed");
    location.replace("/lobby");
  } catch {
    price.textContent = "Disconnect failed. Try again.";
  }
};

picker.onchange = async (): Promise<void> => {
  const model = picker.value;
  vision.disabled = model === "mock" || disconnect.hidden;
  if (vision.disabled) vision.checked = false;
  if (model === "mock" || model === "replay") {
    price.textContent =
      model === "mock"
        ? "Four free illustrations matched to the prompt."
        : "Reuse the last image without generating another.";
    return;
  }
  if (model === "openai") {
    price.textContent = "Each new prompt uses the server’s OpenAI account.";
    return;
  }
  const notice = "Each round uses your OpenRouter credits.";
  price.textContent = notice;
  try {
    const path = "/images/price?model=" + encodeURIComponent(model);
    const { from } = await api<{ from: number | null }>(path);
    if (model === picker.value && typeof from === "number")
      price.textContent = notice + " From $" + from + " per image, plus any input costs.";
  } catch {
    if (model === picker.value) price.textContent = notice + " Price unavailable.";
  }
};
