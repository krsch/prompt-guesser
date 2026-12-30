import { api, byId, message, session } from "./shared.js";
const billing = byId<HTMLSelectElement>("billing");
let catalogRequest = 0;
billing.onchange = (): void => {
  void loadModels();
};
const vision = byId<HTMLInputElement>("bot-vision");
const picker = byId<HTMLSelectElement>("image-model");
const styleInput = byId<HTMLTextAreaElement>("system-prompt");
const ratio = byId<HTMLSelectElement>("aspect-ratio");
const resolution = byId<HTMLSelectElement>("resolution");
const favorite = byId<HTMLButtonElement>("favorite");
const preferenceKey = "prompt-guesser:preferred-model";
interface Capability {
  id: string;
  aspectRatios: string[];
  resolutions: string[];
}
let capabilities: Capability[] = [];
let preferred = "";
try {
  preferred = localStorage.getItem(preferenceKey) ?? "";
} catch {
  favorite.disabled = true;
}
function updatePreference(): void {
  for (const option of Array.from(picker.options)) {
    if (option.dataset["model"])
      option.textContent = (option.value === preferred ? "★ " : "") + option.value;
  }
  favorite.textContent =
    preferred === picker.value ? "Forget preferred model" : "Save preferred model";
}
favorite.onclick = (): void => {
  const next = preferred === picker.value ? "" : picker.value;
  try {
    if (next) localStorage.setItem(preferenceKey, next);
    else localStorage.removeItem(preferenceKey);
    preferred = next;
    updatePreference();
  } catch {
    favorite.textContent = "Browser storage unavailable";
    favorite.disabled = true;
  }
};
function fill(select: HTMLSelectElement, values: string[]): void {
  select.replaceChildren(
    new Option("Model default", ""),
    ...values.map((value) => new Option(value, value)),
  );
  const label = select.closest("label");
  if (label) label.hidden = !values.length;
}
function settings(): object {
  if (["mock", "replay"].includes(picker.value)) return {};
  const systemPrompt = styleInput.value.trim();
  return {
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(ratio.value ? { aspectRatio: ratio.value } : {}),
    ...(resolution.value ? { resolution: resolution.value } : {}),
  };
}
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
        : {
            imageModel: picker.value,
            ...(billing.value === "server" && picker.value !== "mock"
              ? { openRouterBilling: "server" }
              : {}),
            ...settings(),
            botVision: vision.checked && !vision.disabled,
          },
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
  billing.value = "personal";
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
  const request = ++catalogRequest;
  const server = billing.value === "server";
  byId("vision-payer").textContent = billing.value;
  byId("vision-setting").hidden = true;
  try {
    picker.options.length = 1;
    picker.value = "mock";
    byId("generation-settings").hidden = true;
    favorite.hidden = true;
    price.textContent = "Four free illustrations matched to the prompt.";
    vision.disabled = true;
    vision.checked = false;
    const status = await api<{
      connected: boolean;
      serverAvailable?: boolean;
      replay: boolean;
      openai: boolean;
      models: string[];
      capabilities?: Capability[];
    }>(server ? "/images?billing=server" : "/images");
    if (request !== catalogRequest) return;
    byId("billing-field").hidden = !status.serverAvailable;
    if (server && !status.serverAvailable) {
      billing.value = "personal";
      await loadModels();
      return;
    }
    byId("connect").hidden = server || status.connected;
    disconnect.hidden = server || !status.connected;
    byId("vision-setting").hidden = !server && !status.connected;
    if (status.replay)
      picker.add(new Option("Replay last OpenRouter image · free", "replay"));
    if (status.openai) picker.add(new Option("OpenAI · server billed", "openai"));
    capabilities = status.capabilities ?? [];
    for (const model of status.models) {
      const option = new Option(model, model);
      option.dataset["model"] = "true";
      if (model === preferred) picker.add(option, 1);
      else picker.add(option);
    }
    updatePreference();
    if ((server || status.connected) && !status.models.length)
      price.textContent =
        "No OpenRouter models available. Refresh to retry or use the offline sample.";
    const failure = new URLSearchParams(location.search).get("connect");
    if (!server && status.serverAvailable && !status.connected)
      price.textContent =
        "Local illustrations are free. Choose Server account above to use OpenRouter without signing in.";
    if (!server && failure && !status.connected) {
      if (failure === "network")
        price.textContent =
          "The game server couldn’t reach OpenRouter to finish sign-in.";
      else if (/^\d{3}$/.test(failure))
        price.textContent =
          "OpenRouter rejected sign-in (HTTP " + failure + "). Please reconnect.";
      else price.textContent = "Sign-in expired or was canceled. Please reconnect.";
    }
  } catch {
    if (request !== catalogRequest) return;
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
  const request = catalogRequest;
  const server = billing.value === "server";
  const info = capabilities.find((item) => item.id === model);
  fill(ratio, info?.aspectRatios ?? []);
  fill(resolution, info?.resolutions ?? []);
  byId("resolution-cost").hidden = !info?.resolutions.length;
  byId("generation-settings").hidden = model === "mock" || model === "replay";
  favorite.hidden = ["mock", "replay", "openai"].includes(model);
  updatePreference();
  vision.disabled = model === "mock" || byId("vision-setting").hidden;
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
  const notice = server
    ? "Each round uses the server’s OpenRouter credits."
    : "Each round uses your OpenRouter credits.";
  price.textContent = notice;
  try {
    const path =
      "/images/price?model=" +
      encodeURIComponent(model) +
      (server ? "&billing=server" : "");
    const { from } = await api<{ from: number | null }>(path);
    if (request === catalogRequest && model === picker.value && typeof from === "number")
      price.textContent = notice + " From $" + from + " per image, plus any input costs.";
  } catch {
    if (request === catalogRequest && model === picker.value)
      price.textContent = notice + " Price unavailable.";
  }
};
