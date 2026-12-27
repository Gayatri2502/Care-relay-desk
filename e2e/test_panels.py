"""The three panels of the care network, in one tab: HQ makes a provider, a patient asks it for a
visit, it answers, and HQ sees all of it. Also live location, and what leaves the browser."""

import json
import re

import pytest
from axe_playwright_python.sync_playwright import Axe
from playwright.sync_api import expect

from conftest import CARE, CLINIC, ScriptedModel, Visitor, sign_in

SATARA = {"latitude": 17.70123, "longitude": 74.01234}
SYDNEY = {"latitude": -33.8688, "longitude": 151.2093}


def title(page, text):
    expect(page.locator("#view h1").first).to_have_text(text)


def add_provider(page):
    """Returns the sign-in that HQ hands to the new provider."""
    sign_in(page, "hq", "hq")
    page.click(".side >> text=Providers")
    page.click("text=Add a provider")
    page.click("dialog >> text=Save")
    expect(page.locator("#sheet-problem")).to_contain_text("at least 3 letters")
    page.select_option("dialog [name=kind]", "doctor")
    page.fill("dialog [name=name]", "Dr. Test Invented")
    page.fill("dialog [name=area]", "Next door")
    page.fill("dialog [name=km]", "0.2")
    page.check("dialog >> text=Kidney and urine")
    page.check("dialog >> text=Cancer care")
    for name, value in {"opens": "00:00", "closes": "00:00", "noticeMin": "0"}.items():
        page.fill(f"dialog [name={name}]", value)
    page.click("dialog >> text=Save")
    given = [page.locator(f"dialog [data-{name}]").text_content() for name in ("user", "password")]
    page.click("dialog >> text=I have noted it")
    page.click("dialog >> text=Start checking")
    page.click("dialog >> text=Finish checks")
    page.click("dialog >> text=Mark as verified")
    expect(page.locator("#sheet-problem")).to_contain_text("finish every check")
    for box in page.locator("dialog input[type=checkbox]").all():
        box.check()
    page.click("dialog >> text=Mark as verified")
    page.click("dialog >> text=Go live")
    expect(page.locator("dialog .tag").first).to_have_text("Live")
    page.keyboard.press("Escape")
    return given


@pytest.mark.parametrize("width", [1440, 390])
def test_hq_makes_a_doctor_a_patient_books_and_everyone_sees_it_in_one_tab(chrome, width):
    context = chrome.new_context(viewport={"width": width, "height": 860})
    context.set_default_timeout(10_000)
    context.route("https://tiles.openfreemap.org/**", lambda route: route.abort())
    visitor = Visitor(context)
    page = visitor.page
    user, password = add_provider(page)

    page.goto(CARE)
    page.select_option("#f-service", "kidney")
    page.click("text=Find the soonest visit")
    title(page, "Dr. Test Invented can see you soonest")
    page.locator("#view .best .primary").click()
    page.click("dialog >> text=Register")
    page.fill("dialog [name=name]", "Test Person")
    page.fill("dialog [name=age]", "40")
    page.fill("dialog [name=user]", "test-person")
    page.fill("dialog [name=password]", "a long secret")
    page.click("dialog button[type=submit]")
    expect(page.locator("dialog[open]")).to_contain_text("They don't see where you are")
    page.click("text=Send the request")
    title(page, "Your request is waiting")

    sign_in(page, "partner", user, password)
    title(page, "Choose your own password")
    page.fill("[name=old]", password)
    page.fill("[name=password]", "my own password")
    page.click("text=Save the new password")
    title(page, "Dr. Test Invented")
    card = page.locator("[data-visit]")
    expect(card).to_contain_text("Test Person")
    card.get_by_role("button", name="Accept").click()
    expect(card).to_contain_text("Coming")
    card.get_by_role("button", name="Record").click()
    page.fill("dialog textarea", "Likes mornings")
    page.click("text=Save note")
    expect(page.locator("dialog[open]")).to_contain_text("Likes mornings")
    page.click("dialog >> text=Add a follow-up")
    page.fill("dialog [name=text]", "Call next week")
    page.click("dialog button[type=submit]")
    expect(page.locator("dialog[open]")).to_contain_text("Call next week")
    page.keyboard.press("Escape")

    page.goto(CARE)
    page.click("text=Your visits (1 open)")
    title(page, "Your visits")
    expect(page.locator("[data-care-visit]")).to_contain_text("Leave by")
    page.get_by_role("button", name="Change time").click()
    page.locator("dialog .times button").nth(2).click()
    expect(page.locator("[data-care-visit]")).to_contain_text("Waiting for a yes")
    page.get_by_role("button", name="Cancel at").click()
    page.click("text=Yes, cancel it")
    expect(page.locator("[data-care-visit]")).to_contain_text("Cancelled")

    page.goto(f"{CARE}/hq.html")
    page.click(".side >> text=Bookings")
    row = page.locator("[data-booking]", has_text="Dr. Test Invented")
    expect(row).to_contain_text("Cancelled")
    page.click(".side >> text=History")
    expect(page.locator(".log")).to_contain_text("Dr. Test Invented Accepted a visit")
    page.click("text=Reset demo")
    page.click("text=Yes, start again")
    title(page, "Headquarters sign-in")
    page.goto(f"{CARE}/partner.html")
    title(page, "Sign in for hospitals and doctors")
    page.goto(CARE)
    expect(page.locator(".plan")).to_contain_text("Sign in or register")
    assert len(context.pages) == 1
    assert page.evaluate("document.documentElement.scrollWidth") <= width
    assert [p for p in visitor.problems if "ERR_FAILED" not in p] == []
    context.close()


def test_a_no_leads_to_the_next_best_provider(visitor):
    page = visitor.page
    page.goto(CARE)
    page.click("text=Find the soonest visit")
    first = page.locator("#view h1").text_content().removesuffix(" can see you soonest")
    page.locator("#view .best .primary").click()
    page.click("dialog >> text=Asha Demo")
    page.click("dialog button[type=submit]")
    page.click("text=Send the request")
    title(page, "Your request is waiting")
    sign_in(page, "partner", re.sub(r"[^a-z0-9]+", "-", first.lower()))
    page.locator("[data-visit]", has_text="Asha Demo").get_by_role("button", name="Say no").click()
    page.fill("dialog [name=reason]", "The doctor is away")
    page.click("dialog button[type=submit]")
    expect(page.locator("dialog[open]")).to_have_count(0)
    page.goto(CARE)
    page.get_by_text(re.compile("Your visits")).click()
    page.click("text=Find the next best")
    expect(page.locator("dialog[open]")).to_contain_text("The next best visit")
    assert first not in page.locator("dialog[open]").text_content()


@pytest.mark.parametrize("place", [SATARA, SYDNEY], ids=["near", "abroad"])
def test_live_location_stays_out_of_the_assistant_and_the_clinics(visitor, place):
    page = visitor.page
    visitor.context.grant_permissions(["geolocation"], origin=CARE)
    visitor.context.set_geolocation(place)
    pick = lambda r: ("website_book_care", {"provider_id": r[-1]["result"]["providers"][0]["provider_id"], "version": r[-1]["result"]["version"]})
    model = ScriptedModel(guide=[("care_matcher", {"request": "Ask the soonest one for a visit."}), lambda r: str(r[-1])],
                          matcher=[("website_find_care", {"department": "general"}), pick, lambda r: r[-1]["result"]["meaning"]])
    visitor.open(CARE).use_model(model)
    page.click("text=Use my live location")
    if place is SYDNEY:
        page.click("text=Move them around me")
    expect(page.locator(".plan")).to_contain_text("Your live location")
    page.click(".plan button")
    page.click("dialog >> text=Asha Demo")
    page.click("dialog button[type=submit]")
    expect(page.locator("dialog[open]")).to_have_count(0)
    asked = len(visitor.to(f"{CARE}/api/care"))
    visitor.say("Ask the soonest one for a visit")
    dialog = page.locator("dialog.review")
    expect(dialog).to_contain_text("Asha Demo")
    assert len(visitor.to(f"{CARE}/api/care")) == asked, "nothing is sent before the yes"
    dialog.get_by_role("button", name="Yes, send the request").click()
    expect(visitor.replies().last).to_contain_text("NOT booked until the provider says yes")
    title(page, "Your request is waiting")
    digits = [str(value)[:5] for value in place.values()]
    # Our own server gets the place to about a kilometre when the network moves, and the sign-in name.
    sent = [r.url + (r.post_data or "") for r in visitor.requests if not r.url.startswith(("https://tiles.", f"{CARE}/api/care/"))] + [json.dumps(r) for r in model.requests]
    for text in sent:
        assert not any(d in text for d in digits), text[:200]
    assert "Asha" not in "".join(sent)
    assert visitor.to(CLINIC) == []


def test_one_panel_never_opens_another(visitor):
    page = visitor.page
    sign_in(page, "hq", "hq", "provider-demo")
    expect(page.locator("#view [role=alert]")).to_contain_text("wrong")
    sign_in(page, "hq", "lantern-hill-hospital", "provider-demo")
    expect(page.locator("#view [role=alert]")).to_contain_text("wrong")
    page.click("text=Fill in the demo account")
    page.click("#f-submit")
    title(page, "Overview")
    page.goto(f"{CARE}/partner.html")
    title(page, "Sign in for hospitals and doctors")
    page.goto(CARE)
    expect(page.locator(".plan")).to_contain_text("Sign in or register")
    assert page.locator("a[href*='.html']").count() == 0
    asked = [r for r in visitor.to(f"{CARE}/api/care/")]
    assert all(("care_hq" in r.all_headers().get("cookie", "")) <= r.url.endswith("/hq") for r in asked), "HQ's cookie stays with HQ"
    page.goto(f"{CARE}/hq.html")
    title(page, "Overview")
    page.click("text=Bookings")
    assert "Demo" not in page.locator("table").text_content(), "HQ sees no patient names"
    page.click("text=Sign out")
    title(page, "Headquarters sign-in")
    page.go_back()
    expect(page.locator("text=Overview")).to_have_count(0)


def test_no_location_leaves_the_pin_code(visitor):
    page = visitor.page  # The permission was never given, so the browser refuses.
    page.goto(CARE)
    page.click("text=Use my live location")
    expect(page.locator("#view [role=alert]")).to_contain_text("did not share your location")
    page.click(".plan button >> nth=1")
    page.fill("dialog [name=pin]", "415002")
    page.keyboard.press("Enter")
    expect(page.locator(".plan")).to_contain_text("415002")


def test_a_popup_gives_the_focus_back_and_outside_links_ask_first(visitor):
    page = visitor.page
    page.goto(CARE)
    button = page.locator(".plan button").first
    button.focus()
    page.keyboard.press("Enter")
    expect(page.locator("dialog[open]")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(button).to_be_focused()
    page.click("#map-tools a >> nth=-1")
    expect(page.locator("dialog[open]")).to_contain_text("Go to www.openstreetmap.org?")
    page.click("text=Stay here")
    assert len(visitor.context.pages) == 1 and page.url.startswith(CARE)


LANTERN = ("partner", "lantern-hill-hospital")
HQ = ("hq", "hq")
SCREENS = {
    "partner sign in": ("partner", None, ["text=Try it with"]),
    "partner join": ("partner", None, ["text=Join the network"]),
    "partner desk": ("partner", "hospital-desk", []),
    "partner today": (*LANTERN, []),
    "partner record": (*LANTERN, [".segments >> text=Patients", "text=Open record"]),
    "partner tasks": (*LANTERN, [".segments >> text=Follow-ups"]),
    "partner form": (*LANTERN, [".segments >> text=Profile", "text=Change profile"]),
    "partner password": (*LANTERN, ["text=Change password"]),
    "hq sign in": ("hq", None, []),
    "hq overview": (*HQ, []),
    "hq providers": (*HQ, [".side >> text=Providers"]),
    "hq provider": (*HQ, [".side >> text=Providers", "[data-provider=p12] button"]),
    "hq new password": (*HQ, [".side >> text=Providers", "[data-provider=p12] button", "text=Give a new password", "text=Yes, make a new one"]),
    "hq bookings": (*HQ, [".side >> text=Bookings"]),
    "hq matching": (*HQ, [".side >> text=Matching"]),
    "hq history": (*HQ, [".side >> text=History"]),
}


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 360])
@pytest.mark.parametrize("name", SCREENS)
def test_the_panels_break_no_accessibility_rule_and_fit_the_screen(chrome, scheme, width, name):
    context = chrome.new_context(viewport={"width": width, "height": 860}, color_scheme=scheme, bypass_csp=True, reduced_motion="reduce", contrast="more")
    page = context.new_page()
    panel, user, clicks = SCREENS[name]
    if user:
        sign_in(page, panel, user)
        page.locator("text=Sign out").first.wait_for()
    else:
        page.goto(f"{CARE}/{panel}.html")
        page.wait_for_selector("#f-user")
    for click in clicks:
        page.locator(click).first.click()
    page.wait_for_timeout(200)
    found = Axe().run(page, options={"runOnly": ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]}).response["violations"]
    assert [f"{v['id']}: {n['target']} {n['failureSummary']}" for v in found for n in v["nodes"]] == []
    assert page.evaluate("document.documentElement.scrollWidth") <= width
    context.close()
