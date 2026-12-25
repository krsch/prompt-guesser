import { api, copyRoomCode, loadSession, setRoomCode } from "./shared.js";

declare global {
  interface Window {
    hostRoom: () => Promise<void>;
    copyLastRoomCode: () => Promise<void>;
  }
}

const form = document.getElementById("join-form") as HTMLFormElement;
const statusLine = document.getElementById("status-line");
const nameInput = document.getElementById("display-name") as HTMLInputElement;
const roomInput = document.getElementById("room-code-input") as HTMLInputElement;

nameInput.readOnly = true;

const picker = document.getElementById("image-model") as HTMLSelectElement;
const price = document.getElementById("image-price") as HTMLElement;
const disconnect = document.getElementById("disconnect") as HTMLButtonElement;

void init();

async function init(): Promise<void> {
  const session = await loadSession();
  if (!session) {
    redirectToLogin();
    return;
  }
  nameInput.value = session.name;
  void loadModels();
  setRoomCode("—");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await joinExisting();
});

// Expose functions for inline onclick handlers.
window.hostRoom = hostRoom;
window.copyLastRoomCode = copyLastRoomCode;

async function hostRoom(): Promise<void> {
  try {
    const game = await api("/games", {
      headers: { "X-Image-Model": picker.value },
      method: "POST",
    });
    setRoomCode(game.id);
    setStatus(`Created game ${game.id}. Redirecting…`);
    window.location.href = `/game/${encodeURIComponent(game.id)}`;
  } catch (error) {
    setStatus(`Could not create game: ${(error as Error).message}`);
  }
}

async function joinExisting(): Promise<void> {
  const code = roomInput.value.trim();
  if (!code) {
    setStatus("Enter a room code.");
    return;
  }

  try {
    await api(`/games/${encodeURIComponent(code)}/lobby/join`, {
      method: "POST",
    });
    setRoomCode(code);
    setStatus(`Joined ${code}. Redirecting…`);
    window.location.href = `/game/${encodeURIComponent(code)}`;
  } catch (error) {
    setStatus(`Could not join: ${(error as Error).message}`);
  }
}

async function copyLastRoomCode(): Promise<void> {
  try {
    await copyRoomCode();
    setStatus("Copied last room code (after you join or host).");
  } catch (error) {
    setStatus((error as Error)?.message ?? "Clipboard not available.");
  }
}

function redirectToLogin(): void {
  const url = new URL("/login", window.location.origin);
  url.searchParams.set("next", window.location.pathname);
  window.location.replace(url.toString());
}

function setStatus(message: string): void {
  if (statusLine) statusLine.textContent = message;
}

async function loadModels(): Promise<void> {
  try {
    const status = (await api("/images")) as {
      connected: boolean;
      replay: boolean;
      openai: boolean;
      models: string[];
    };
    (document.getElementById("connect") as HTMLElement).hidden = status.connected;
    disconnect.hidden = !status.connected;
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
    await api("/images/account", { method: "DELETE" });
    location.replace("/lobby");
  } catch {
    price.textContent = "Disconnect failed. Try again.";
  }
};

picker.onchange = async (): Promise<void> => {
  const model = picker.value;
  if (model === "mock" || model === "replay") {
    price.textContent = "Every round shows the same image for free.";
    return;
  }
  if (model === "openai") {
    price.textContent = "Each new prompt uses the server’s OpenAI account.";
    return;
  }
  const notice = "Each round uses your OpenRouter credits.";
  price.textContent = notice;
  try {
    const { from } = await api("/images/price?model=" + encodeURIComponent(model));
    if (model === picker.value && typeof from === "number")
      price.textContent = notice + " From $" + from + " per image, plus any input costs.";
  } catch {
    if (model === picker.value) price.textContent = notice + " Price unavailable.";
  }
};
