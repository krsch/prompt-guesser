"""Run against pnpm start (without OPENAI_API_KEY) with Python Playwright."""
import os
from playwright.sync_api import sync_playwright, expect


def play(browser):
    base = os.getenv("GAME_URL", "http://localhost:8787")

    def guest(name, url):
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.set_default_timeout(6000)
        page.goto(url)
        page.fill("#display-name", name)
        page.click("button[type=submit]")
        page.wait_for_url("**/lobby*")
        return page

    host = guest("Iris", base + "/lobby")
    host.click("#cta-host")
    host.wait_for_url("**/game/*")
    code = host.url.split("/")[-1]
    expect(host.locator("#room-code")).to_have_text(code)
    expect(host.get_by_text("Start game")).to_be_disabled()
    host.context.grant_permissions(["clipboard-read", "clipboard-write"])
    host.click("#copy-room")
    expect(host.locator("#status-line")).to_have_text("Copied to clipboard.")
    assert host.evaluate("navigator.clipboard.readText()") == code
    host.click("#invite")
    host.wait_for_function("async () => (await navigator.clipboard.readText()).includes('/lobby?room=')")
    invite = host.evaluate("navigator.clipboard.readText()")

    def join(name):
        page = guest(name, invite)
        expect(page.locator("#room-code-input")).to_have_value(code)
        page.click("button[type=submit]")
        expect(page.locator("#board")).to_be_visible()
        return page

    giver, matcher, voter = map(join, ["Nova", "Leo", "Zoe"])
    expect(host.locator(".player")).to_have_count(4)
    host.select_option("#giver", label="Nova")
    host.get_by_text("Start game").click()
    expect(host.locator("textarea")).to_have_count(0)

    def submit(page, text):
        page.fill("textarea", text)
        page.click("#actions button")

    expect(giver.locator("#timer")).to_contain_text("s left")
    submit(giver, "Pink moon")
    expect(host.locator("#picture img")).to_be_visible()
    expect(host.locator("#timer")).to_be_hidden()
    host.wait_for_function("document.querySelector('img')?.naturalWidth > 0")
    submit(matcher, "PINK moon!")
    expect(matcher.locator("#actions")).to_contain_text("You matched")
    matcher.reload()
    expect(matcher.locator("#actions")).to_contain_text("You matched")
    submit(matcher, "Quiet lake")
    submit(host, "Blue hills")
    expect(host.locator("#actions")).to_contain_text("Decoy recorded")
    host.reload()
    expect(host.locator("#actions")).to_contain_text("Blue hills")
    submit(voter, "blue hills!")
    expect(voter.get_by_text("Blue hills · Your decoy")).to_be_disabled()
    expect(matcher.locator("#description")).to_contain_text("No vote needed")
    host.get_by_text("Quiet lake", exact=True).click()
    expect(host.locator("#description")).to_have_text("Vote recorded.")
    host.reload()
    expect(host.locator("#description")).to_have_text("Vote recorded.")
    voter.get_by_text("Pink moon", exact=True).click()
    for page in [host, giver, matcher, voter]:
        expect(page.locator("#phase-title")).to_have_text("The reveal")
        expect(page.locator(".original")).to_contain_text("Pink moon")
        expect(page.locator("#picture img")).to_be_visible()
        expect(page.locator("#actions")).to_contain_text("Votes from Iris")
        expect(page.locator("#player-list")).to_contain_text("Decoy +1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    voter.get_by_text("Leave room").click()
    expect(host.locator("#giver option")).to_have_count(3)
    host.get_by_text("Manage players").click()
    host.once("dialog", lambda dialog: dialog.accept())
    host.get_by_text("Kick Leo").click()
    expect(matcher.locator("#board")).to_be_hidden()
    expect(host.get_by_text("Next round")).to_be_disabled()
    voter.wait_for_url("**/lobby")
    voter.goto(invite)
    voter.click("button[type=submit]")
    host.select_option("#giver", label="Nova")
    host.get_by_text("Next round").click()
    expect(giver.locator("textarea")).to_be_visible()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        play(playwright.chromium.launch(executable_path=os.getenv("CHROMIUM")))
