import { api, byId, message } from "./shared.js";
const input = byId<HTMLInputElement>("display-name");
const form = byId<HTMLFormElement>("login-form");
const status = byId("status-line");
const next = new URL(location.href).searchParams.get("next") ?? "";
input.value = localStorage.getItem("prompt-guesser:player-name") ?? "";
form.onsubmit = async (event): Promise<void> => {
  event.preventDefault();
  const playerName = input.value.trim();
  if (!playerName) {
    status.textContent = "Please enter your name.";
    return;
  }
  const button = byId<HTMLButtonElement>("submit");
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api("/session", { playerName });
    localStorage.setItem("prompt-guesser:player-name", playerName);
    location.replace(/^\/(lobby|game\/[\w-]+)(\?.*)?$/.test(next) ? next : "/lobby");
  } catch (error) {
    status.textContent = message(error);
    button.disabled = false;
  }
};
