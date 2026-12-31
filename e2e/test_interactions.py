"""How the pages answer to a press: nothing jumps, nothing that somebody did gets lost."""

import re

import pytest
from playwright.sync_api import expect

from conftest import CARE, demo_in

PHONE = {"width": 390, "height": 844}


@pytest.fixture
def page(context):
    return context.new_page()


def overlaps(one, other):
    return one["x"] < other["x"] + other["width"] and other["x"] < one["x"] + one["width"] and one["y"] < other["y"] + other["height"] and other["y"] < one["y"] + one["height"]


def test_the_menu_stays_and_shows_the_chosen_section(page):
    page.set_viewport_size(PHONE)
    demo_in(page, "hq")
    menu = page.locator(".side")
    menu.evaluate("(el) => { el.first = true; }")
    menu.get_by_role("button", name="Activity").click()
    expect(page.locator("h1").first).to_have_text("Activity")
    assert menu.evaluate("(el) => el.first") is True  # The same menu, not a new one.
    chosen, box = menu.locator("[aria-current]").bounding_box(), menu.bounding_box()
    assert chosen["x"] >= box["x"] and chosen["x"] + chosen["width"] <= box["x"] + box["width"]


def test_a_switch_moves_and_keeps_the_focus(page):
    demo_in(page, "partner", "blue-kite-clinic")
    switch = page.get_by_role("switch")
    switch.evaluate("(el) => { el.first = true; }")
    switch.click()
    expect(switch).to_have_attribute("aria-checked", "false")
    assert switch.evaluate("(el) => el.first && el === document.activeElement") is True


def test_an_answered_request_never_turns_into_another_one(page):
    demo_in(page, "partner", "lantern-hill-hospital")
    rows = page.locator("section[aria-labelledby=attention] li[data-visit]")
    names = rows.locator("[data-do=openVisit]").all_inner_texts()
    rows.nth(1).evaluate("(el) => { el.second = true; }")
    rows.first.locator("[data-do=accept]").click()
    expect(rows).to_have_count(len(names) - 1)
    assert rows.first.evaluate("(el) => el.second") is True
    assert rows.first.locator("[data-do=openVisit]").inner_text() == names[1]


def test_choosing_a_day_keeps_the_row_of_days(page):
    page.set_viewport_size(PHONE)
    demo_in(page)
    page.locator("[data-do='care.chooseProvider']").first.click()
    days = page.locator("dialog[open] [aria-labelledby=day-label]")
    days.evaluate("(el) => { el.first = true; }")
    days.get_by_role("button").last.click()
    expect(days.get_by_role("button").last).to_have_attribute("aria-pressed", "true")
    assert days.evaluate("(el) => el.first && el.scrollLeft > 0") is True


def test_the_search_field_follows_the_page(page):
    demo_in(page)
    page.fill("#f-words", "nobody has this name")
    page.click("text=Show everyone")
    expect(page.locator("#f-words")).to_have_value("")
    expect(page.locator("[data-provider]").first).to_be_visible()


def test_a_problem_goes_away_when_the_field_is_corrected(page):
    page.goto(f"{CARE}/partner.html")
    form = page.locator("form[data-form=signIn]")
    form.locator("[type=submit]").click()
    expect(form.locator(".form-problem")).to_have_count(2)
    form.locator("[name=user]").fill("blue-kite-clinic")
    expect(form.locator(".form-problem")).to_have_count(1)
    expect(form.locator("[name=user]")).not_to_have_attribute("aria-invalid", "true")
    expect(form.locator("[name=password]")).to_have_attribute("aria-invalid", "true")


def test_a_working_button_keeps_its_size(page):
    page.goto(f"{CARE}/partner.html")
    button = page.locator("[data-do=demoIn]").first
    before = button.bounding_box()
    page.route("**/api/care/partner", lambda route: None)  # The answer never comes.
    button.click()
    expect(button).to_have_attribute("aria-busy", "true")
    page.mouse.move(0, 0)
    page.wait_for_timeout(500)
    assert button.bounding_box() == before


@pytest.mark.parametrize("panel", ["index", "partner", "hq"])
def test_a_notice_never_covers_get_help_and_can_be_closed(page, panel):
    page.set_viewport_size(PHONE)
    demo_in(page, panel)
    page.wait_for_timeout(400)
    help_button = page.locator("[popovertarget=sos-sheet]").first.bounding_box()
    notices = page.locator(".toast")
    for box in [item.bounding_box() for item in notices.all()]:
        assert not overlaps(box, help_button)
    welcome = page.locator(".toast", has_text=re.compile("Welcome"))
    welcome.get_by_role("button", name="Close this notice").click()
    expect(welcome).to_have_count(0, timeout=1500)
