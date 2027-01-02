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
  await expect(image).toHaveAccessibleName(/white sailboat/);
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

test("quick play is a regular room with human guests and removable bots", async ({
  page: host,
  browser,
}) => {
  test.setTimeout(120000);
  await login(host, "Iris");
  await host.getByRole("button", { name: "Quick play with bots" }).click();
  await expect(host.locator(".player")).toHaveCount(4);
  await expect(host.locator("#giver option:checked")).toContainText("(bot)");
  await expect(host.locator("#invite")).toBeVisible();
  const code = await host.locator("#room-code").innerText();
  const friend = await browser.newPage();
  await login(friend, "Leo", "/lobby?room=" + code);
  await friend.locator("#submit").click();
  await expect(friend.locator(".player")).toHaveCount(5);
  await expect(friend.getByRole("button", { name: "Add bot" })).toHaveCount(0);
  await host.getByText("Manage players").click();
  await host.getByText("Remove Kit (bot)").click();
  await expect(friend.locator(".player")).toHaveCount(4);
  await host.getByRole("button", { name: "Add bot" }).click();
  await expect(friend.locator(".player")).toHaveCount(5);

  await host.getByText("Start game").click();
  await expect(host.locator("#phase-title")).toContainText("is writing");
  await host.reload();
  await expect(host.locator("#picture img")).toHaveCount(0);
  await expect(host.locator("#picture img")).toBeVisible({ timeout: 20000 });
  await expect(friend.locator("#picture img")).toHaveAttribute(
    "src",
    (await host.locator("#picture img").getAttribute("src")) ?? "",
  );
  await submit(friend, "Blue ink on a folded map");
  await submit(host, "Waves of ink below the evening sky");
  await expect(
    host.getByText("Waves of ink below the evening sky · Your decoy"),
  ).toBeDisabled({ timeout: 35000 });
  await host.locator("#actions button:enabled").first().click();
  await friend.locator("#actions button:enabled").first().click();
  await expect(host.locator(".original")).toContainText("(bot)", { timeout: 15000 });
  await expect(host.locator("#giver option:checked")).toHaveText("Iris");
  await host.locator("#giver").selectOption({ label: "Sage (bot)" });
  await friend.getByText("Leave room").click();
  await expect(host.locator("#giver option")).toHaveCount(4);
  await expect(host.locator("#giver option:checked")).toHaveText("Sage (bot)");
  await host.locator("#giver").selectOption({ label: "Iris" });
  await host.getByText("Next round").click();
  await expect(host.locator("textarea")).toBeVisible();
  await expect(host.locator("#picture img")).toHaveCount(0);
  await host.reload();
  await expect(host.locator("textarea")).toBeVisible();
  await expect(host.locator("#picture img")).toHaveCount(0);
  await submit(host, "A little cabin in the snow");
  await expect(host.locator("#phase-title")).toHaveText("Creating the image…");
  await expect(host.locator("#timer")).toContainText("elapsed");
  await expect(host.locator("#generation-wait")).toBeVisible();
  await expect(host.locator("#picture img")).toHaveCount(0);
  await expect(host.locator("#picture img")).toHaveAttribute("src", "/samples/cabin.svg");
  await expect(host.locator(".original")).toContainText("A little cabin in the snow", {
    timeout: 45000,
  });
  await expect(host.locator("#giver option:checked")).toHaveText("Kit (bot)");
});

test("Quick play only requests bot vision after the host opts in", async ({ page }) => {
  await page.route("**/api/images", (route) =>
    route.fulfill({
      json: {
        connected: true,
        models: ["test/fast"],
        capabilities: [{ id: "test/fast", aspectRatios: ["16:9"], resolutions: ["1K"] }],
        openai: false,
        replay: false,
      },
    }),
  );
  await page.route("**/api/images/price?*", (route) =>
    route.fulfill({ json: { from: 0.02 } }),
  );
  await page.route("**/api/games?mode=quick", (route) =>
    route.fulfill({ status: 400, json: { error: { message: "Test room" } } }),
  );
  await login(page, "Vic");
  const vision = page.locator("#bot-vision");
  await expect(vision).toBeVisible();
  await expect(vision).toBeDisabled();
  await page.locator("#image-model").selectOption("test/fast");
  await expect(vision).not.toBeChecked();
  await expect(page.locator("#image-price")).toContainText("$0.02");
  await page.locator("#favorite").click();
  await page.reload();
  await expect(page.locator("#image-model")).toHaveValue("mock");
  await expect(page.locator("#image-model option").nth(1)).toHaveText("★ test/fast");
  await page.locator("#image-model").selectOption("test/fast");
  await page.locator("#generation-settings summary").click();
  await page.locator("#system-prompt").fill("Oil painting");
  await page.locator("#aspect-ratio").selectOption("16:9");
  await page.locator("#resolution").selectOption("1K");
  await vision.check();
  const room = page.waitForRequest("**/api/games?mode=quick");
  await page.locator("#quick").click();
  expect((await room).postDataJSON()).toEqual({
    imageModel: "test/fast",
    botVision: true,
    systemPrompt: "Oil painting",
    aspectRatio: "16:9",
    resolution: "1K",
  });
  await page.locator("#image-model").selectOption("mock");
  await expect(vision).not.toBeChecked();
  await expect(vision).toBeDisabled();
});

test("server billing is opt-in and works without personal authorization", async ({
  page,
}) => {
  await page.route("**/api/images", (route) =>
    route.fulfill({ json: { connected: false, serverAvailable: true, models: [] } }),
  );
  await page.route("**/api/images?billing=server", (route) =>
    route.fulfill({
      json: { connected: false, serverAvailable: true, models: ["test/server"] },
    }),
  );
  await page.route("**/api/images/price?*", (route) =>
    route.fulfill({ json: { from: 0.02 } }),
  );
  await page.route("**/api/games", (route) =>
    route.fulfill({ status: 400, json: { error: { message: "Test room" } } }),
  );
  await login(page, "Host");
  await expect(page.locator("#billing")).toHaveValue("personal");
  await page.locator("#billing").selectOption("server");
  await expect(page.locator("#image-model")).toHaveValue("mock");
  await page.locator("#image-model").selectOption("test/server");
  await expect(page.locator("#image-price")).toContainText("server’s OpenRouter credits");
  await page.locator("#bot-vision").check();
  const room = page.waitForRequest("**/api/games");
  await page.locator("#cta-host").click();
  expect((await room).postDataJSON()).toEqual({
    imageModel: "test/server",
    botVision: true,
    openRouterBilling: "server",
  });
  await page.locator("#billing").selectOption("personal");
  await expect(page.locator("#image-model")).toHaveValue("mock");
  await expect(page.locator("#bot-vision")).not.toBeChecked();
});
