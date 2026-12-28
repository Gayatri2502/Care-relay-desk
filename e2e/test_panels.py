"""The three panels of the care network with one set of records: every journey from the patient's
button to headquarters' table, on one device and on two, and what happens when something fails."""

import json
import re
from pathlib import Path

import pytest
from axe_playwright_python.sync_playwright import Axe
from playwright.sync_api import expect

from conftest import CARE, CLINIC, PLAIN, ScriptedModel, Visitor, demo_in, open_patient, sign_in

BLUE, LANTERN = "blue-kite-clinic", "lantern-hill-hospital"
POP = "dialog[open]"
PROBLEM = f"{POP} [role=alert]"


def title(page, text):
    expect(page.locator("#view h1").first).to_have_text(text)


def said(page, text):
    expect(page.locator(".toasts")).to_contain_text(text)


def tab(page, name):
    page.locator("#view nav [data-do=tab]", has_text=name).first.click()


def pick(page, provider, day=1, time=2):
    """Opens a provider in the patient's list, and chooses a day and a time. Returns the time's words."""
    page.locator("[data-provider]", has_text=provider).get_by_role("button", name="Book").click()
    page.locator(f"{POP} [data-do='care.chooseDay']").nth(day).click()
    page.locator(f"{POP} .times-box button").nth(time).click()
    return page.locator(f"{POP} .chosen b").text_content()


def book(page, provider="Blue Kite Clinic", **chosen):
    when = pick(page, provider, **chosen)
    page.click("text=Confirm booking")
    expect(page.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully booked.")
    expect(page.locator(POP)).to_contain_text(when)
    expect(page.locator(POP)).to_contain_text("Please arrive a few minutes before your appointment.")
    page.click(f"{POP} >> text=Done")
    title(page, "My visits")
    return when


def visit(page, when):
    """The patient's card of the visit at one time."""
    return page.locator("[data-care-visit]", has_text=when)


def row(page, table, *words):
    """The rows of a panel's table with all these words. Searches first, so a second page is no problem."""
    found = page.locator(f"[data-table={table}] tbody tr")
    for word in words:
        found = found.filter(has_text=word)
    return found


@pytest.fixture
def people(context):
    """A patient, a provider and headquarters, each on their own page of the same demo."""
    pages = {}
    for name, panel, user in (("patient", "index", ""), ("provider", "partner", BLUE), ("hq", "hq", "hq")):
        pages[name] = context.new_page()
        pages[name].problems = []
        pages[name].on("pageerror", lambda e, list_=pages[name].problems: list_.append(str(e)))
        demo_in(pages[name], panel, user)
    yield pages
    assert [problem for page in pages.values() for problem in page.problems] == []


# ---- The journey that a judge takes ----
def test_one_booking_has_the_same_status_on_all_three_panels_until_the_end(people):
    patient, provider, hq = people["patient"], people["provider"], people["hq"]
    tab(provider, "Appointments")
    tab(hq, "Appointments")
    when = book(patient, day=2, time=5)
    for page in (provider, hq):  # Nobody reloads: each page asks for news by itself.
        page.bring_to_front()
        page.fill("#visits-word", "Asha")
        expect(row(page, "visits", when)).to_contain_text("Confirmed", timeout=15_000)
    expect(visit(patient, when)).to_contain_text("Confirmed")

    row(provider, "visits", when).get_by_role("button", name="Check in").click()
    said(provider, "Asha Patil is checked in.")
    expect(visit(patient, when)).to_contain_text("Checked in", timeout=15_000)
    said(patient, "You are checked in at Blue Kite Clinic.")
    expect(row(hq, "visits", when)).to_contain_text("Checked in", timeout=15_000)

    row(provider, "visits", when).get_by_role("button", name="Complete").click()
    provider.click(f"{POP} button[type=submit]")
    expect(row(provider, "visits", when)).to_contain_text("Completed")
    expect(row(hq, "visits", when)).to_contain_text("Completed", timeout=15_000)
    patient.locator("[data-do='care.showPart'][data-value=history]").click()
    expect(visit(patient, when)).to_contain_text("Completed", timeout=15_000)


def test_moving_and_cancelling_frees_the_time_and_everyone_sees_it(people):
    patient, provider, hq = people["patient"], people["provider"], people["hq"]
    first = book(patient, day=2, time=3)
    visit(patient, first).get_by_role("button", name="Change time").click()
    expect(patient.locator(f"{POP} h2")).to_have_text("Choose a new time")
    patient.locator(f"{POP} [data-do='care.chooseDay']").nth(3).click()
    patient.locator(f"{POP} .times-box button").nth(4).click()
    second = patient.locator(f"{POP} .chosen b").text_content()
    patient.click("text=Save the new time")
    expect(patient.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully moved.")
    patient.click(f"{POP} >> text=Done")
    expect(visit(patient, second)).to_contain_text("Confirmed")
    expect(visit(patient, first)).to_have_count(0)

    tab(provider, "Appointments")
    provider.fill("#visits-word", "asha")
    expect(row(provider, "visits", second)).to_contain_text("Confirmed", timeout=15_000)
    expect(row(provider, "visits", first)).to_have_count(0)

    visit(patient, second).get_by_role("button", name="Cancel").click()
    expect(patient.locator(f"{POP} h2")).to_have_text("Are you sure you want to cancel this appointment?")
    expect(patient.locator(f"{POP} >> text=No, keep it")).to_be_focused()  # A quick Enter destroys nothing.
    patient.keyboard.press("Enter")
    expect(visit(patient, second)).to_contain_text("Confirmed")
    visit(patient, second).get_by_role("button", name="Cancel").click()
    patient.click("text=Yes, cancel it")
    expect(patient.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully cancelled.")
    patient.click(f"{POP} >> text=Book another")

    expect(row(provider, "visits", second)).to_contain_text("Cancelled", timeout=15_000)
    tab(hq, "Appointments")
    hq.fill("#visits-word", "asha")
    expect(row(hq, "visits", second)).to_contain_text("Cancelled", timeout=15_000)
    row(hq, "visits", second).click()
    for step in ("Booked by the patient", "Moved to", "Cancelled by the patient"):
        expect(hq.locator(POP)).to_contain_text(step)
    assert pick(patient, "Blue Kite Clinic", day=3, time=4) == second, "the time is free again"


def test_a_request_is_not_booked_until_the_hospital_accepts_and_a_no_offers_the_next_best(context):
    patient, provider = context.new_page(), context.new_page()
    demo_in(patient)
    demo_in(provider, "partner", LANTERN)
    whens = []
    for time in (4, 7):
        whens.append(pick(patient, "Lantern Hill Hospital", day=2, time=time))
        patient.click("text=Send the request")
        expect(patient.locator(f"{POP} h2")).to_have_text("Your request has been sent.")
        expect(patient.locator(POP)).to_contain_text("It is not booked yet")
        patient.click(f"{POP} >> text=Done")
        expect(visit(patient, whens[-1])).to_contain_text("Waiting for an answer")
        patient.click("#tab-book")
    todo = lambda when: provider.locator(".todo li[data-visit]", has_text=when).filter(has_text="Asha Patil")
    todo(whens[0]).get_by_role("button", name="Accept").click(timeout=15_000)
    said(provider, "Appointment confirmed.")
    todo(whens[1]).get_by_role("button", name="Decline").click()
    provider.fill(f"{POP} [name=reason]", "The doctor is away")
    provider.click("text=Yes, decline")
    expect(todo(whens[1])).to_have_count(0)

    patient.click("#tab-visits")
    expect(visit(patient, whens[0])).to_contain_text("Confirmed", timeout=15_000)
    patient.locator("[data-do='care.showPart'][data-value=history]").click()
    declined = visit(patient, whens[1])
    expect(declined).to_contain_text("They wrote: The doctor is away", timeout=15_000)
    declined.get_by_role("button", name="Find another").click()
    expect(patient.locator(f"{POP} h2")).to_contain_text("Next best: ")
    expect(patient.locator(f"{POP} h2")).not_to_contain_text("Lantern Hill")


# ---- Two devices, one time ----
def test_two_devices_share_one_demo_and_only_one_of_them_gets_the_time(chrome, context):
    phone = chrome.new_context(viewport={"width": 390, "height": 844})
    phone.set_default_timeout(10_000)
    laptop, mobile = context.new_page(), phone.new_page()
    demo_in(laptop)
    laptop.locator("[data-do='care.account']").first.click()
    code = laptop.locator(f"{POP} .code").text_content()
    laptop.keyboard.press("Escape")

    mobile.goto(f"{CARE}/index.html")  # A new patient on another device, in the same demo.
    mobile.click("#sign")
    mobile.click("text=Continue a demo from another device")
    mobile.fill("[name=code]", code.lower())
    mobile.click("text=Open this demo")
    said(mobile, "This page now shows the other device's demo.")
    if not mobile.locator(POP).count():
        mobile.click("#sign")
    mobile.click("text=I am new here. Register")
    for name, value in {"name": "Second Person", "age": "41", "user": "second-person", "password": "a long secret"}.items():
        mobile.fill(f"{POP} [name={name}]", value)
    mobile.click(f"{POP} button[type=submit]")
    expect(mobile.locator("#sign")).to_have_text("Sign out")

    # Dr. Tara alone does skin care in the evening, so there is one place for each time.
    for page in (laptop, mobile):
        page.select_option("#f-service", "teeth")
        page.locator("[data-provider]", has_text="Two Bridges Dental").get_by_role("button", name="Book").click()
        page.locator(f"{POP} [data-do='care.chooseDoctor']", has_text="Dr. Aman Example").click()
        page.locator(f"{POP} [data-do='care.chooseDay']").nth(2).click()
        page.locator(f"{POP} .times-box button").nth(6).click()
    when = laptop.locator(f"{POP} .chosen b").text_content()
    assert mobile.locator(f"{POP} .chosen b").text_content() == when
    mobile.evaluate("window.fetch = ((real) => async (...all) => { await new Promise((go) => setTimeout(go, 400)); return real(...all); })(window.fetch)")
    laptop.click("text=Confirm booking")
    mobile.click("text=Confirm booking")
    expect(laptop.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully booked.")
    expect(mobile.locator(PROBLEM)).to_contain_text("Nothing was booked", timeout=15_000)
    expect(mobile.locator("text=successfully booked")).to_have_count(0)
    expect(mobile.locator(f"{POP} .times-box button", has_text=when.split(", ")[1])).to_have_count(0)  # It left the list.

    hq = phone.new_page()  # Headquarters on the phone sees one booking, made on the laptop.
    demo_in(hq, "hq", "hq")
    tab(hq, "Appointments")
    hq.fill("#visits-word", "aman")
    expect(row(hq, "visits", when)).to_have_count(1)
    expect(row(hq, "visits", when)).to_contain_text("Asha Patil")
    phone.close()


def test_two_visitors_never_see_each_other(chrome, context):
    one, other = context.new_page(), chrome.new_context().new_page()
    demo_in(one)
    when = book(one, day=2, time=9)
    demo_in(other, "partner", BLUE)
    tab(other, "Appointments")
    other.fill("#visits-word", "asha")
    expect(row(other, "visits")).not_to_have_count(0)
    expect(row(other, "visits", when)).to_have_count(0)
    other.context.close()


# ---- When something fails ----
def test_a_failed_booking_never_says_booked_and_can_be_tried_again(visitor):
    page = visitor.page
    demo_in(page)
    pick(page, "Blue Kite Clinic")
    page.route("**/api/care/patient", lambda route: route.fulfill(status=500, body="broken"))
    page.click("text=Confirm booking")
    expect(page.locator(PROBLEM)).to_be_visible()
    expect(page.locator("text=successfully")).to_have_count(0)
    page.unroute("**/api/care/patient")
    page.click("text=Confirm booking")
    expect(page.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully booked.")
    page.click(f"{POP} >> text=Done")
    page.route("**/api/care/patient", lambda route: route.abort())
    page.locator("[data-care-visit]").first.get_by_role("button", name="Cancel").click()
    page.click("text=Yes, cancel it")
    expect(page.locator(PROBLEM)).to_be_visible()
    expect(page.locator("text=successfully cancelled")).to_have_count(0)


def test_a_quick_double_press_books_once_and_shows_that_it_works(visitor):
    page = visitor.page
    demo_in(page)
    pick(page, "Blue Kite Clinic", day=2)
    asked = []
    def slow(route):
        if '"do":"request"' in route.request.post_data:
            asked.append(route)
            page.wait_for_timeout(300)
        route.continue_()
    page.route("**/api/care/patient", slow)
    page.locator("text=Confirm booking").dblclick()
    expect(page.locator(f"{POP} h2")).to_have_text("Your appointment has been successfully booked.")
    assert len(asked) == 1


def test_forms_say_what_is_missing_next_to_the_field(visitor):
    page = visitor.page
    page.goto(CARE)
    page.click("#sign")
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(PROBLEM)).to_be_visible()
    page.click("text=I am new here. Register")
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(f"{POP} [name=name]")).to_have_attribute("aria-invalid", "true")
    for name, value in {"name": "Test Person", "age": "400", "user": "test-person", "password": "a long secret"}.items():
        page.fill(f"{POP} [name={name}]", value)
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(f"{POP} [name=age]")).to_have_attribute("aria-invalid", "true")
    expect(page.locator(f"{POP} [name=name]")).to_have_value("Test Person")  # What was typed stays.


# ---- Headquarters and the providers ----
def add_provider(page):
    """Returns the sign-in that HQ hands to the new provider."""
    demo_in(page, "hq", "hq")
    tab(page, "Providers")
    page.click("text=Add a provider")
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(f"{POP} [name=name]")).to_have_attribute("aria-invalid", "true")
    page.select_option(f"{POP} [name=kind]", "doctor")
    page.fill(f"{POP} [name=name]", "Dr. Test Invented")
    page.fill(f"{POP} [name=area]", "Next door")
    page.fill(f"{POP} [name=km]", "0.2")
    page.check(f"{POP} >> text=Kidney and urine")
    page.check(f"{POP} >> text=Cancer care")
    page.select_option(f"{POP} [name=instant]", "false")
    for name, value in {"opens": "00:00", "closes": "00:00", "noticeMin": "0"}.items():
        page.fill(f"{POP} [name={name}]", value)
    page.click(f"{POP} button[type=submit]")
    given = [page.locator(f"{POP} [data-{name}]").text_content() for name in ("user", "password")]
    page.click("text=I have noted it")
    page.click(f"{POP} >> text=Start checking")
    page.click(f"{POP} >> text=Finish checks")
    page.click("text=Mark as verified")
    expect(page.locator(PROBLEM)).to_contain_text("finish every check")
    for box in page.locator(f"{POP} input[type=checkbox]").all():
        box.check()
    page.click("text=Mark as verified")
    page.click(f"{POP} >> text=Go live")
    expect(page.locator(f"{POP} .tag").first).to_have_text("Live")
    page.keyboard.press("Escape")
    return given


@pytest.mark.parametrize("width", [1440, 390])
def test_hq_makes_a_doctor_who_gets_a_patient_all_in_one_tab(chrome, width):
    context = chrome.new_context(viewport={"width": width, "height": 860})
    context.set_default_timeout(10_000)
    context.route("https://tiles.openfreemap.org/**", lambda route: route.abort())
    visitor = Visitor(context)
    page = visitor.page
    user, password = add_provider(page)

    page.goto(CARE)
    page.select_option("#f-service", "kidney")
    when = pick(page, "Dr. Test Invented")
    page.click("text=Send the request")
    page.click("text=I am new here. Register")
    for name, value in {"name": "Test Person", "age": "40", "user": "test-person", "password": "a long secret"}.items():
        page.fill(f"{POP} [name={name}]", value)
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(f"{POP} .chosen b")).to_have_text(when)  # The time that was chosen before the registration.
    page.click("text=Send the request")
    expect(page.locator(f"{POP} h2")).to_have_text("Your request has been sent.")

    sign_in(page, "partner", user, password)
    title(page, "Choose your own password")
    page.fill("[name=old]", password)
    page.fill("[name=password]", "my own password")
    page.click("text=Save the new password")
    title(page, "Dr. Test Invented")
    page.locator(".todo [data-visit], .todo li[data-visit]").get_by_role("button", name="Accept").click()
    said(page, "Appointment confirmed.")
    tab(page, "Patients")
    row(page, "patients", "Test Person").click()
    page.fill(f"{POP} textarea", "Likes mornings")
    page.click("text=Save note")
    expect(page.locator(POP)).to_contain_text("Likes mornings")
    page.click(f"{POP} >> text=Add a follow-up")
    page.fill(f"{POP} [name=text]", "Call next week")
    page.click(f"{POP} button[type=submit]")
    expect(page.locator(POP)).to_contain_text("Call next week")
    page.keyboard.press("Escape")

    page.goto(CARE)
    page.click("#tab-visits")
    expect(visit(page, when)).to_contain_text("Confirmed")
    page.goto(f"{CARE}/hq.html")
    tab(page, "Patients")
    row(page, "patients", "Test Person").click()
    expect(page.locator(POP)).to_contain_text("Dr. Test Invented")
    assert "Likes mornings" not in page.content(), "the notes stay with the provider"
    page.keyboard.press("Escape")

    page.click("text=Start the demo again")
    page.click("text=Yes, start again")
    title(page, "Headquarters")
    expect(page.locator("#sign")).to_have_text("Sign in")
    page.goto(CARE)
    expect(page.locator("#sign")).to_have_text("Sign in")
    page.select_option("#f-service", "kidney")
    expect(page.locator("[data-provider]", has_text="Dr. Test Invented")).to_have_count(0)
    assert len(context.pages) == 1
    assert page.evaluate("document.documentElement.scrollWidth") <= width
    assert [p for p in visitor.problems if "ERR_FAILED" not in p] == []
    context.close()


def test_what_hq_changes_reaches_the_patient_and_the_provider(people):
    patient, provider, hq = people["patient"], people["provider"], people["hq"]
    when = book(patient, day=2, time=6)
    tab(hq, "Appointments")
    hq.fill("#visits-word", "asha blue")
    row(hq, "visits", when).get_by_role("button", name="Cancel").click(timeout=15_000)
    hq.click(f"{POP} button[type=submit]")  # A reason is needed: two people will read it.
    expect(hq.locator(f"{POP} [name=reason]")).to_have_attribute("aria-invalid", "true")
    hq.fill(f"{POP} [name=reason]", "The building is closed")
    hq.click("text=Yes, cancel it")
    said(hq, "Appointment cancelled.")
    said(patient, "was cancelled by headquarters")
    tab(provider, "Appointments")
    provider.fill("#visits-word", "asha")
    expect(row(provider, "visits", when)).to_contain_text("Cancelled", timeout=15_000)

    tab(hq, "Patients")
    row(hq, "patients", "Asha Patil").get_by_role("button", name="Edit").click()
    hq.fill(f"{POP} [name=phone]", "+91 00000 00099")
    hq.click(f"{POP} button[type=submit]")
    said(hq, "Changes saved.")
    tab(provider, "Patients")
    expect(row(provider, "patients", "Asha Patil")).to_contain_text("+91 00000 00099", timeout=15_000)

    tab(hq, "Providers")
    row(hq, "providers", "Blue Kite Clinic").get_by_role("button", name="Pause").click()
    hq.click("text=Yes, pause it")
    expect(row(hq, "providers", "Blue Kite Clinic")).to_contain_text("Paused")
    expect(provider.locator("#view")).to_contain_text("Headquarters paused your profile", timeout=15_000)
    patient.click("#tab-book")
    expect(patient.locator("[data-provider]", has_text="Blue Kite Clinic")).to_have_count(0, timeout=15_000)
    row(hq, "providers", "Blue Kite Clinic").get_by_role("button", name="Go live").click()
    expect(patient.locator("[data-provider]", has_text="Blue Kite Clinic")).to_have_count(1, timeout=15_000)


def test_a_call_back_request_reaches_headquarters_and_the_patient_sees_the_answer(people):
    patient, hq = people["patient"], people["hq"]
    patient.click("#sign")
    expect(patient.locator("#sign")).to_have_text("Sign in")
    patient.goto(f"{CARE}/?tab=clinics")
    open_patient(patient, "Ananya Das")  # Too far from every clinic, so she needs a person.
    patient.click("text=Find my clinic")
    title(patient, "No clinic can see you before 11:00")
    patient.click("text=Ask for a call back")
    expect(patient.locator("#view")).to_contain_text("Headquarters has your request")
    line = hq.locator(".todo li", has_text="Asked for a call back")
    expect(line).to_contain_text("Ananya Das", timeout=20_000)
    line.get_by_role("button", name="Answer").click()
    expect(hq.locator(POP)).to_contain_text("Call Ananya Das back")
    assert Axe().run(hq).response["violations"] == []
    hq.click(f"{POP} >> text=Mark as answered")
    said(hq, "Marked as answered.")
    expect(line).to_have_count(0)
    said(patient, "answered your call-back request")
    expect(patient.locator("#view")).to_contain_text("answered your last request")


def test_step_free_only_shows_places_that_say_so(visitor):
    page = visitor.open(f"{CARE}/").page
    row_of = lambda name: page.locator("[data-provider]", has=page.get_by_role("heading", name=name))  # Another card's reason can name it too.
    expect(row_of("Banyan Lane Clinic")).to_have_count(1)
    page.get_by_label("Only places with a step-free entrance").check()
    expect(page.locator("[data-provider]").first).not_to_contain_text("nearest to you")  # A nearer one may be hidden.
    expect(row_of("Banyan Lane Clinic")).to_have_count(0)
    expect(row_of("Blue Kite Clinic")).to_contain_text("Step-free entrance")
    expect(page.get_by_label("Only places with a step-free entrance")).to_be_focused()
    page.select_option("[name=service]", label="Dentist")
    page.select_option("[name=kind]", label="Clinic")
    page.click("text=Show everyone")
    expect(page.get_by_label("Only places with a step-free entrance")).not_to_be_checked()
    expect(row_of("Two Bridges Dental")).to_have_count(1)
    assert [p for p in visitor.problems if "ERR_FAILED" not in p] == []


def test_what_a_provider_changes_reaches_the_patients_list(people):
    patient, provider = people["patient"], people["provider"]
    provider.get_by_role("switch", name="Taking new patients").click()
    said(provider, "You are paused.")
    expect(patient.locator("[data-provider]", has_text="Blue Kite Clinic")).to_have_count(0, timeout=15_000)
    provider.get_by_role("switch", name="Taking new patients").click()
    expect(patient.locator("[data-provider]", has_text="Blue Kite Clinic")).to_have_count(1, timeout=15_000)

    tab(provider, "Doctors")
    provider.click("text=Add a doctor")
    provider.fill(f"{POP} [name=name]", "Dr. Extra Invented")
    provider.check(f"{POP} >> text=General doctor")
    provider.click(f"{POP} button[type=submit]")
    said(provider, "Dr. Extra Invented can take visits now.")
    patient.locator("[data-provider]", has_text="Blue Kite Clinic").get_by_role("button", name="Book").click()
    expect(patient.locator(f"{POP} [data-do='care.chooseDoctor']", has_text="Dr. Extra Invented")).to_have_count(1, timeout=15_000)
    patient.keyboard.press("Escape")
    provider.get_by_role("switch", name="Dr. Extra Invented takes visits").click()
    said(provider, "Dr. Extra Invented is away.")
    row(provider, "doctors", "Dr. Extra Invented").get_by_role("button", name="Dr. Extra Invented", exact=True).click()
    provider.click(f"{POP} >> text=Remove")
    provider.click("text=Yes, remove")
    expect(row(provider, "doctors", "Dr. Extra Invented")).to_have_count(0)

    provider.locator("#view .days button").nth(2).click()  # Closing a time takes it away from the patients.
    free = provider.locator("#view .times button[aria-pressed=true]").last
    time = re.match(r"[\d:]+(?: [ap]m)?", free.text_content())[0]
    free.click()
    expect(provider.locator(f"#view .times button[aria-pressed=false]", has_text=time)).to_have_count(1)


def test_the_tables_search_filter_sort_and_turn_pages(visitor):
    page = visitor.page
    demo_in(page, "hq", "hq")
    page.click("text=Waiting for an answer")  # A figure opens the rows that it counts.
    expect(page.locator("#visits-status")).to_have_value("requested")
    rows = page.locator("[data-table=visits] tbody tr")
    assert rows.count() and all("Waiting for an answer" in text for text in rows.all_text_contents())
    page.select_option("#visits-status", "")
    expect(rows).to_have_count(12)
    first = rows.first.text_content()
    page.click("#visits-next")
    assert rows.first.text_content() != first
    page.click("#visits-back")
    page.select_option("#visits-provider", label="Blue Kite Clinic")
    assert all("Blue Kite Clinic" in text for text in rows.all_text_contents())
    page.fill("#visits-word", "zzzz")
    expect(page.locator("[data-table=visits]")).to_contain_text("Nothing fits.")
    page.click("text=Clear the search")
    expect(rows).to_have_count(12)
    page.click("#visits-by-patient")
    names = page.locator("[data-table=visits] tbody td:nth-child(2) .link").all_text_contents()
    assert names == sorted(names)
    expect(page.locator("th[aria-sort=ascending]")).to_contain_text("Patient")
    page.click("#visits-by-patient")
    expect(page.locator("th[aria-sort=descending]")).to_contain_text("Patient")
    page.locator("#visits-word").press_sequentially("asha")  # The page draws itself after each letter, and typing goes on.
    expect(page.locator("#visits-word")).to_be_focused()
    expect(page.locator("#visits-word")).to_have_value("asha")
    assert all("Asha" in text for text in rows.all_text_contents())


# ---- Signing in ----
def test_one_panel_never_opens_another(visitor):
    page = visitor.page
    sign_in(page, "hq", "hq", "provider-demo")
    expect(page.locator("#view [role=alert]").first).to_contain_text("wrong")
    sign_in(page, "hq", LANTERN, "provider-demo")
    expect(page.locator("#view [role=alert]").first).to_contain_text("wrong")
    demo_in(page, "hq", "hq")
    title(page, "Overview")
    page.goto(f"{CARE}/partner.html")
    title(page, "Hospitals, clinics and doctors")
    page.goto(CARE)
    expect(page.locator("#sign")).to_have_text("Sign in")
    assert page.locator("a[href*='.html']").count() == 0
    asked = visitor.to(f"{CARE}/api/care/")
    assert all(("care_hq" in r.all_headers().get("cookie", "")) <= r.url.endswith("/hq") for r in asked), "HQ's cookie stays with HQ"
    page.goto(f"{CARE}/hq.html")
    title(page, "Overview")
    page.click("#sign")
    title(page, "Headquarters")
    page.go_back()
    expect(page.locator("text=Overview")).to_have_count(0)


TEN = ["asha-demo", "rohan-demo", "fatima-demo", "arjun-demo", "kavya-demo", "imran-demo", "meenakshi-demo", "harpreet-demo", "ananya-demo", "vihaan-demo"]


def test_the_demo_accounts_are_on_the_sign_in_pages_and_nowhere_else(visitor):
    page = visitor.page
    shown = {}
    for panel in ("index", "partner", "hq"):
        page.goto(f"{CARE}/{panel}.html")
        if panel == "index":
            page.click("#sign")
        page.locator(".demo li").first.wait_for()
        shown[panel] = [tuple(item.locator("code").all_text_contents()) for item in page.locator(".demo li").all()]
    page.goto(f"{CARE}/index.html")
    page.click("#sign")
    expect(page.locator("dialog .demo")).to_contain_text("The password of each one is patient-demo")
    assert shown == {"index": [(name,) for name in TEN], "partner": [(LANTERN, "provider-demo"), (BLUE, "provider-demo")], "hq": [("hq", "hq-demo-2027")]}


@pytest.mark.parametrize("width", [1440, 390])
def test_the_sign_button_is_black_and_in_the_same_place_on_every_page(chrome, width):
    context = chrome.new_context(viewport={"width": width, "height": 860}, color_scheme="light")
    page = context.new_page()
    places = {}
    for panel in ("index", "partner", "hq"):
        page.goto(f"{CARE}/{panel}.html")
        page.wait_for_timeout(300)
        box, help_ = page.locator("#sign").bounding_box(), page.locator("[popovertarget=sos-sheet]:visible").first.bounding_box()
        assert page.locator("#sign").evaluate("(el) => getComputedStyle(el).backgroundColor") in ("rgb(0, 0, 0)", "rgb(17, 17, 17)", "rgb(18, 18, 20)"), panel
        assert box["x"] >= help_["x"] + help_["width"], "right of Get help"
        places[panel] = (round(box["x"] + box["width"]), round(box["y"]), round(box["height"]))
    assert len(set(places.values())) == 1, places
    context.close()


def test_the_site_never_asks_for_the_visitors_location(visitor):
    page = visitor.page
    page.add_init_script("""for (const name of ['getCurrentPosition', 'watchPosition']) Geolocation.prototype[name] = () => { console.error('asked for the location'); };""")
    demo_in(page)
    page.locator("[data-do='care.choosePlace']").click()
    expect(page.locator(POP)).to_contain_text("An Indian PIN code")
    assert "live location" not in page.locator(POP).text_content()
    page.fill("[name=pin]", "415002")
    page.keyboard.press("Enter")
    expect(page.locator(".near")).to_contain_text("415002")
    assert not [p for p in visitor.problems if "location" in p]


# ---- Pop-ups ----
def test_a_popup_is_in_the_centre_keeps_the_focus_and_gives_it_back(visitor):
    page = visitor.page
    demo_in(page)
    button = page.locator("[data-do='care.chooseProvider']").first
    button.focus()
    page.keyboard.press("Enter")
    expect(page.locator(POP)).to_be_visible()
    page.wait_for_timeout(400)
    box = page.locator(POP).bounding_box()
    assert abs(box["x"] + box["width"] / 2 - 720) < 2 and abs(box["y"] + box["height"] / 2 - 450) < 2
    for _ in range(12):
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement === document.body || Boolean(document.activeElement.closest('dialog'))")
    page.keyboard.press("Escape")
    expect(page.locator(POP)).to_have_count(0)
    expect(button).to_be_focused()
    page.click("#map-tools a >> nth=-1")
    expect(page.locator(POP)).to_contain_text("Go to www.openstreetmap.org?")
    page.click("text=Stay here")
    assert len(visitor.context.pages) == 1 and page.url.startswith(CARE)


@pytest.mark.parametrize("site", [CARE, PLAIN], ids=["database", "no database"])
def test_the_booking_stays_after_the_page_is_loaded_again(visitor, site):
    page = visitor.page
    demo_in(page, site=site)
    when = book(page, day=2, time=8)
    page.reload()
    page.click("#tab-visits")
    expect(visit(page, when)).to_contain_text("Confirmed")
    demo_in(page, "partner", BLUE, site=site)
    tab(page, "Appointments")
    page.fill("#visits-word", "asha")
    expect(row(page, "visits", when)).to_contain_text("Confirmed")


def test_a_visit_goes_into_the_calendar_and_the_advice_reaches_only_the_patient(people):
    patient, provider, hq = people["patient"], people["provider"], people["hq"]
    when = book(patient, day=2, time=5)
    visit(patient, when).locator("[data-do='care.openVisit']").first.click()
    with patient.expect_download() as saved:
        patient.click(f"{POP} >> text=Add to calendar")
    text = Path(saved.value.path()).read_text()
    assert saved.value.suggested_filename == "visit.ics"
    assert "SUMMARY:Visit at Blue Kite Clinic" in text and text.count("BEGIN:VALARM") == 2 and "Asha" not in text
    patient.keyboard.press("Escape")

    tab(provider, "Appointments")
    provider.fill("#visits-word", "Asha")
    row(provider, "visits", when).get_by_role("button", name="Check in").click()
    row(provider, "visits", when).get_by_role("button", name="Complete").click()
    provider.fill(f"{POP} [name=advice]", "Drink water and rest.")
    provider.select_option(f"{POP} [name=back]", "7")
    provider.click(f"{POP} button[type=submit]")
    expect(row(provider, "visits", when)).to_contain_text("Completed")
    patient.locator("[data-do='care.showPart'][data-value=history]").click()
    expect(visit(patient, when)).to_contain_text("Drink water and rest.", timeout=15_000)
    expect(visit(patient, when)).to_contain_text("Come back around")
    tab(hq, "Appointments")
    hq.fill("#visits-word", "Asha")
    expect(row(hq, "visits", when)).to_contain_text("Completed", timeout=15_000)
    assert "Drink water" not in hq.content()


# ---- When something goes wrong ----
def test_a_first_answer_that_is_lost_comes_by_itself_later(context):
    page = context.new_page()
    lost = []

    def lose(route):
        lost.append(1)
        route.abort() if len(lost) == 1 else route.continue_()

    page.route("**/api/care/patient", lose)
    page.goto(CARE)
    expect(page.locator("[data-provider]").first).to_be_visible(timeout=25_000)
    assert len(lost) > 1


def test_a_slow_start_says_that_it_is_still_working(context):
    page = context.new_page()
    page.route("**/api/care/patient", lambda route: None)
    page.goto(CARE)
    note = page.locator(".slow-note")
    expect(note).to_have_css("opacity", "0")
    expect(note).to_have_css("opacity", "1", timeout=6000)


def test_the_map_says_when_it_cannot_load_and_tries_again_on_request(context):
    page = context.new_page()
    broken = [True]
    page.route("**/india-map.js*", lambda route: route.abort() if broken[0] else route.continue_())
    page.goto(CARE)
    note = page.locator("#map-note")
    expect(note).to_contain_text("The map didn't load.")
    expect(page.locator("[data-provider]").first).to_be_visible()  # The list does not need the map.
    broken[0] = False
    page.click("#map-again")
    expect(note).to_contain_text("The streets didn't load.", timeout=15_000)  # Tests never get the tiles.


def test_a_browser_without_3d_graphics_is_told_so(context):
    page = context.new_page()
    page.add_init_script("HTMLCanvasElement.prototype.getContext = () => null")
    page.goto(CARE)
    expect(page.locator("#map-note")).to_contain_text("can't draw the map")
    expect(page.locator("#map-again")).to_be_hidden()


# ---- The assistant ----
@pytest.mark.parametrize("yes", [True, False])
def test_the_assistant_books_only_after_a_yes_and_sends_no_name(visitor, yes):
    page = visitor.page
    choose = lambda r: ("website_book_care", {"provider_id": r[-1]["result"]["providers"][0]["provider_id"], "version": r[-1]["result"]["version"]})
    model = ScriptedModel(guide=[("care_matcher", {"request": "Book the soonest one."}), lambda r: str(r[-1])],
                          matcher=[("website_find_care", {"department": "skin"}), choose, lambda r: json.dumps(r[-1])])
    demo_in(page)
    visitor.use_model(model)
    visitor.say("Book the soonest skin doctor")
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text("Book this visit?")
    assert not [r for r in visitor.to(f"{CARE}/api/care") if '"do":"request"' in (r.post_data or "")], "nothing is sent before the yes"
    dialog.get_by_role("button", name="Yes, book it" if yes else "Not now").click()
    if yes:
        expect(visitor.replies().last).to_contain_text("booked and confirmed")
        title(page, "My visits")
    else:
        expect(visitor.replies().last).to_contain_text("You chose Not now, so nothing was booked.")
        assert not [r for r in visitor.to(f"{CARE}/api/care") if '"do":"request"' in (r.post_data or "")]
    sent = [r.url + (r.post_data or "") for r in visitor.requests if not r.url.startswith(("https://tiles.", f"{CARE}/api/care/"))] + [json.dumps(r) for r in model.requests]
    assert "Asha" not in "".join(sent)
    assert visitor.to(CLINIC) == []


# ---- Can everybody use it? ----
P, H = ("partner", BLUE), ("hq", "hq")
TAB = "#view nav [data-do=tab][data-value={}]"
SCREENS = {
    "partner sign in": ("partner", None, []),
    "partner join": ("partner", None, ["text=Join the network"]),
    "partner today": (*P, []),
    "partner appointments": (*P, [TAB.format("visits")]),
    "partner visit": (*P, [TAB.format("visits"), "[data-table=visits] tbody tr"]),
    "partner patients": (*P, [TAB.format("patients")]),
    "partner record": (*P, [TAB.format("patients"), "[data-table=patients] tbody tr"]),
    "partner doctors": (*P, [TAB.format("doctors")]),
    "partner doctor": (*P, [TAB.format("doctors"), "text=Add a doctor"]),
    "partner tasks": (*P, [TAB.format("tasks")]),
    "partner profile": (*P, [TAB.format("profile"), "text=Change profile"]),
    "partner account": (*P, ["[data-do=account]"]),
    "hq sign in": ("hq", None, []),
    "hq overview": (*H, []),
    "hq providers": (*H, [TAB.format("providers")]),
    "hq provider": (*H, [TAB.format("providers"), "[data-row=p12]"]),
    "hq new password": (*H, [TAB.format("providers"), "[data-row=p12]", "text=Give a new password", "text=Yes, make a new one"]),
    "hq patients": (*H, [TAB.format("patients")]),
    "hq patient": (*H, [TAB.format("patients"), "[data-table=patients] tbody tr"]),
    "hq appointments": (*H, [TAB.format("visits")]),
    "hq cancel": (*H, [TAB.format("visits"), "[data-do=askCancel]"]),
    "hq reports": (*H, [TAB.format("reports")]),
    "hq activity": (*H, [TAB.format("activity")]),
}


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 360])
@pytest.mark.parametrize("name", SCREENS)
def test_the_panels_break_no_accessibility_rule_and_fit_the_screen(chrome, scheme, width, name):
    context = chrome.new_context(viewport={"width": width, "height": 860}, color_scheme=scheme, bypass_csp=True, reduced_motion="reduce", contrast="more")
    page = context.new_page()
    panel, user, clicks = SCREENS[name]
    if user:
        demo_in(page, panel, user)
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
