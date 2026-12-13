"""Run with Python Playwright and Chromium against npm run dev. Review POSTs are mocked."""
import os
from shutil import which

from playwright.sync_api import expect, sync_playwright


def check_review(page, locale, mobile):
    requests = []
    fail = False
    hold = False
    pending = []

    def respond(route):
        requests.append(route.request.post_data_json)
        if hold:
            pending.append(route)
            return
        route.fulfill(status=503 if fail else 201, json={})

    page.route("**/api/public/reviews", respond)
    base = os.getenv("BASE_URL", "http://localhost:3000")
    page.goto(f"{base}/{locale}/reviews", timeout=120000)
    trigger = page.get_by_role("button", name="Write a Review" if locale == "en" else "Kirjoita arvostelu")
    dialog = page.get_by_role("dialog")
    name, contact, comment = [dialog.get_by_role("textbox").nth(i) for i in range(3)]
    submit = dialog.locator("[type=submit]")
    checks = dialog.get_by_role("checkbox")

    def activate(button):
        button.tap() if mobile else button.click()

    def fresh():
        activate(trigger)
        for field in (name, contact, comment):
            expect(field).to_have_value("")
        expect(dialog).to_contain_text("5/5")
        assert checks.evaluate_all("items => items.map(item => item.checked)") == [False, True, False]
        expect(dialog.get_by_role("alert")).to_have_count(0)

    def draft():
        name.fill("QA")
        contact.fill("R-1234")
        comment.fill("Fresh berries and easy pickup.")
        activate(dialog.get_by_text("★", exact=True).nth(2))
        activate(checks.last)

    fresh()
    for close in ("button", "cross", "escape"):
        draft()
        page.keyboard.press("Escape")
        activate(trigger)
        expect(comment).to_have_value("Fresh berries and easy pickup.")
        before = len(requests)
        fail = True
        activate(submit)
        expect(dialog.get_by_role("alert")).to_be_visible()
        expect(name).to_have_value("QA")
        fail = False
        activate(submit)
        expect(dialog.get_by_role("heading")).to_have_text(
            "Thank you for your review!" if locale == "en" else "Kiitos arvostelustasi!"
        )
        if close == "escape":
            page.keyboard.press("Escape")
        else:
            buttons = dialog.get_by_role("button")
            activate(buttons.last if close == "button" else buttons.first)
        expect(trigger).to_be_focused()
        fresh()
        assert len(requests) == before + 2
        assert requests[-1] == requests[-2]
        assert requests[-1]["rating"] == 3 and requests[-1]["crmConsent"]

    draft()
    activate(checks.first)
    before = len(requests)
    hold = True
    with page.expect_request("**/api/public/reviews"):
        activate(submit)
    expect(submit).to_be_disabled()
    dialog.locator("form").evaluate("form => form.requestSubmit()")
    page.keyboard.press("Escape")
    expect(dialog).to_be_visible()
    pending.pop().fulfill(status=201, json={})
    hold = False
    expect(dialog.locator("form")).to_have_count(0)
    page.keyboard.press("Escape")
    fresh()
    assert len(requests) == before + 1 and requests[-1]["isAnonymous"]

    for state in ("draft", "error", "success"):
        draft()
        if state != "draft":
            fail = state == "error"
            activate(submit)
            expect(dialog.get_by_role("alert") if fail else dialog.locator("form")).to_have_count(
                1 if fail else 0
            )
        before = len(requests)
        page.reload()
        expect(dialog).to_have_count(0)
        fresh()
        assert len(requests) == before


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium"))
        for language in ("en", "fi"):
            for touch in (False, True):
                size = (320, 568) if touch else (1280, 900)
                tab = browser.new_page(viewport=dict(zip(("width", "height"), size)),
                                       is_mobile=touch, has_touch=touch)
                check_review(tab, language, touch)
                print(language, size, "passed")
                tab.close()
        browser.close()
