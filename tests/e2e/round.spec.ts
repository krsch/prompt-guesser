import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, name: string, url = "/lobby"): Promise<void> {
  await page.goto(url);
  await page.locator("#display-name").fill(name);
  await page.locator("#submit").click();
  await expect(page.locator("#cta-host")).toBeEnabled();
}

async function hostRoom(host: Page): Promise<string> {
  await host.locator("#cta-host").click();
  await host.waitForURL("**/game/*");
  const code = new URL(host.url()).pathname.split("/").pop();
  if (!code) throw new Error("Missing room code");
  await expect(host.locator("#room-code")).toHaveText(code);
  await expect(host.getByText("Start game")).toBeDisabled();
  return code;
}

async function submit(page: Page, text: string): Promise<void> {
  await page.locator("textarea").fill(text);
  await page.locator("#actions button").click();
}

test("four guests play a round, recover submissions, manage the room and start again", async ({
  browser,
  page: host,
}) => {
  await login(host, "Iris");
  const code = await hostRoom(host);
  await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const clipboard = (): Promise<string> =>
    host.evaluate(() => navigator.clipboard.readText());
  await host.locator("#copy-room").click();
  await expect(host.locator("#status-line")).toHaveText("Copied to clipboard.");
  await expect.poll(clipboard).toBe(code);
  await host.locator("#invite").click();
  await expect.poll(clipboard).toContain("/lobby?room=" + code);
  const invite = await clipboard();

  async function join(name: string, fastClock = false): Promise<Page> {
    // Each guest needs a separate cookie jar.
    const guest = await browser.newPage();
    await login(guest, name, invite);
    await expect(guest.locator("#room-code-input")).toHaveValue(code);
    if (fastClock) await guest.clock.setFixedTime(new Date(Date.now() + 600_000));
    await guest.locator("#submit").click();
    await expect(guest.locator("#board")).toBeVisible();
    return guest;
  }
  const giver = await join("Nova", true);
  const matcher = await join("Leo");
  const voter = await join("Zoe");
  await expect(host.locator(".player")).toHaveCount(4);
  await host.locator("#giver").selectOption({ label: "Nova" });
  await host.getByText("Start game").click();
  await expect(giver.locator("#timer")).toContainText("s left");
  await expect(host.locator("textarea")).toHaveCount(0);
  await submit(giver, "Pink moon");
  const image = host.locator("#picture img");
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await expect(host.locator("#timer")).toBeHidden();
  await expect(host.locator("#picture small")).toContainText("Sample image");

  await submit(matcher, "PINK moon!");
  await expect(matcher.locator("#actions")).toContainText("You matched");
  await matcher.reload();
  await expect(matcher.locator("#actions")).toContainText("You matched");
  await submit(matcher, "Quiet lake");
  await submit(host, "Blue hills");
  await expect(host.locator("#actions")).toContainText("Decoy recorded");
  await host.reload();
  await expect(host.locator("#actions")).toContainText("Blue hills");
  await submit(voter, "blue hills!");
  await expect(voter.getByText("Blue hills · Your decoy")).toBeDisabled();
  await expect(matcher.locator("#description")).toContainText("No vote needed");
  await host.getByText("Quiet lake", { exact: true }).click();
  await expect(host.locator("#description")).toHaveText("Vote recorded.");
  await host.reload();
  await expect(host.locator("#description")).toHaveText("Vote recorded.");
  await voter.getByText("Pink moon", { exact: true }).click();
  for (const player of [host, giver, matcher, voter]) {
    await expect(player.locator("#phase-title")).toHaveText("The reveal");
    await expect(player.locator(".original")).toContainText("Pink moon");
    await expect(player.locator("#picture img")).toBeVisible();
    await expect(player.locator("#actions")).toContainText("Votes from Iris");
    await expect(player.locator("#player-list")).toContainText("Decoy +1");
    expect(
      await player.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    ).toBe(true);
  }

  await voter.getByText("Leave room").click();
  await expect(host.locator("#giver option")).toHaveCount(3);
  await host.getByText("Manage players").click();
  host.once("dialog", (dialog) => dialog.accept());
  await host.getByText("Kick Leo").click();
  await expect(matcher.locator("#board")).toBeHidden();
  await expect(host.getByText("Next round")).toBeDisabled();
  await voter.waitForURL("**/lobby");
  await voter.goto(invite);
  await voter.locator("#submit").click();
  await expect(host.locator("#giver option")).toHaveCount(3);
  await host.locator("#giver").selectOption({ label: "Nova" });
  await host.getByText("Next round").click();
  await expect(giver.locator("textarea")).toBeVisible();
  await giver.context().clearCookies();
  await submit(giver, "After expiry");
  await expect(giver.locator("#status-line")).toContainText("session expired");
  await giver.locator("#display-name").fill("Nova again");
  await giver.locator("#submit").click();
  await expect(giver.locator("#room-code-input")).toHaveValue(code);
});

test("HTTP polling keeps the roster current until live updates reconnect", async ({
  page: host,
  browser,
}) => {
  await login(host, "Host");
  // Refuse the handshake until the guest appears via HTTP polling.
  await host.addInitScript(() => {
    globalThis.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(sessionStorage.getItem("allowLive") ? url : "ws://localhost:1/blocked");
      }
    };
  });
  const code = await hostRoom(host);
  await expect(host.locator("#connection")).toContainText("periodic");
  const other = await browser.newPage();
  await login(other, "Guest", "/lobby?room=" + code);
  await other.locator("#new-guest").click();
  await other.locator("#display-name").fill("Replacement");
  await other.locator("#submit").click();
  await expect(other.locator("#room-code-input")).toHaveValue(code);
  await other.locator("#submit").click();
  await expect(host.locator("#player-list")).toContainText("Replacement");
  await host.evaluate(() => sessionStorage.setItem("allowLive", "1"));
  await expect(host.locator("#connection")).toBeEmpty({ timeout: 18_000 });
  await other.goBack();
  await expect(other.locator("#cta-host")).toBeEnabled();
  await expect(other.locator("#submit")).toBeEnabled();
  await other.goto("/game/does-not-exist");
  await expect(other.locator("#connection")).toContainText("Room not found");
});

test("one guest can bluff, vote and write a prompt in solo practice", async ({
  page,
}) => {
  await login(page, "Iris");
  await page.getByRole("button", { name: "Practice solo" }).click();
  await expect(page.locator("#player-list .player")).toHaveCount(4);
  await expect(page.locator("#giver option:checked")).toContainText("(bot)");
  await expect(page.locator("#invite")).toBeHidden();
  await page.getByText("Start game").click();
  await expect(page.locator("#phase-title")).toContainText("is writing");
  await page.reload();
  await expect(page.locator("#picture img")).toBeVisible();
  await submit(page, "Waves of ink below the evening sky");
  await expect(page.locator("#actions button")).toHaveCount(4);
  await expect(
    page.getByText("Waves of ink below the evening sky · Your decoy"),
  ).toBeDisabled();
  await page.locator("#actions button:enabled").first().click();
  await expect(page.locator("#phase-title")).toHaveText("The reveal");
  await expect(page.locator(".original")).toContainText("(bot)");
  await expect(page.locator("#giver option:checked")).toHaveText("Iris");
  await page.getByText("Next round").click();
  await expect(page.locator("textarea")).toBeVisible();
  await expect(page.locator("#picture img")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("textarea")).toBeVisible();
  await expect(page.locator("#picture img")).toHaveCount(0);
  await submit(page, "A little boat on a lilac sea");
  await expect(page.locator("#picture img")).toBeVisible();
  await expect(page.locator(".original")).toContainText("A little boat on a lilac sea", {
    timeout: 15000,
  });
  await expect(page.locator(".answer")).toHaveCount(4);
  await expect(page.locator("#actions")).toContainText("Votes from");
  await page.getByText("Exit practice").click();
  await expect(page.locator("#cta-host")).toBeEnabled();
});
