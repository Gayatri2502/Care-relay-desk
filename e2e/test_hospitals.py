"""The Hospitals tab from sign-in to the hospital's answer, with the real server, twice: on
PostgreSQL and without a database. The assistant uses a scripted model."""

import io
import json
import re

import pytest
from PIL import Image
from playwright.sync_api import expect

from conftest import CARE, CLINICS, PLAIN, ScriptedModel, demo_in

ASHA = "00-2026-0107-9199"
PATIENTS = [("Asha Patil", ASHA, "415001", "Maharashtra"), ("Rohan Deshmukh", "00-2026-0215-8380", "411001", "Maharashtra"), ("Fatima Shaikh", "00-2026-0323-7571", "400001", "Maharashtra"),
            ("Arjun Reddy", "00-2026-0431-6762", "500001", ""), ("Kavya Nair", "00-2026-0539-5955", "682001", "Kerala"), ("Imran Qureshi", "00-2026-0647-5145", "110001", "Delhi"),
            ("Meenakshi Iyer", "00-2026-0755-4336", "600001", "Tamil Nadu"), ("Harpreet Singh", "00-2026-0863-3527", "143001", "Punjab"), ("Ananya Das", "00-2026-0971-2718", "700001", "West Bengal"),
            ("Vihaan Gowda", "00-2026-1079-1909", "560001", "Karnataka")]


def title(page, text):
    expect(page.locator("#view h1")).to_have_text(text, timeout=15_000)


def sign_in(page, id_=ASHA, site=CARE):
    page.goto(site)
    page.click("#tab-hospitals")
    page.fill("#patient-id", id_)
    page.keyboard.press("Enter")
    title(page, "Enter your code")
    page.fill("#patient-code", page.locator(".demo-code b").text_content())
    page.keyboard.press("Enter")
    expect(page.locator("#view h1")).to_contain_text("Hello, ")


def show(page, pin=None):
    if pin:
        page.fill("#pin", pin)
    page.click("text=Show hospitals")
    expect(page.locator("#view h1")).to_contain_text("Hospitals near")
    expect(page.locator("[data-hospital]").first).to_be_visible()


def ask(page, note=""):
    page.locator("[data-hospital]").first.get_by_role("button", name="Ask for a visit").click()
    title(page, "Ask for a visit")
    if note:
        page.fill("#note", note)
    page.click("text=Send request")


@pytest.mark.parametrize("name,id_,pin,state", PATIENTS)
def test_every_demo_id_is_recognised_and_opens_that_patients_own_area(visitor, name, id_, pin, state):
    page = visitor.page
    sign_in(page, id_)
    title(page, f"Hello, {name.split()[0]}")
    expect(page.locator(".who")).to_contain_text(name)
    expect(page.locator("#pin")).to_have_value(pin)
    show(page)
    title(page, f"Hospitals near {pin}")
    expect(page.locator("#view .lead")).to_contain_text(state)
    assert page.locator("[data-hospital]").count() >= 3
    assert [p for p in visitor.problems if "ERR_FAILED" not in p] == []


def test_the_demo_list_signs_in_with_one_press(visitor):
    page = visitor.page
    page.goto(CARE)
    page.click("#tab-hospitals")
    expect(page.locator(".demo-ids button")).to_have_count(10)
    page.click(".demo-ids button:has-text('Kavya Nair')")
    title(page, "Hello, Kavya")


@pytest.mark.parametrize("typed,problem", [("123", "14 digits"), ("00-2026-0107-9198", "One of the digits is wrong"), ("00-2026-0107-9207", "We don't know this ID"), ("2345 6789 0123", "Aadhaar")])
def test_a_wrong_id_says_what_is_wrong(visitor, typed, problem):
    page = visitor.page
    page.goto(CARE)
    page.click("#tab-hospitals")
    page.fill("#patient-id", typed)
    page.click("#view button:text-is('Continue')")
    expect(page.get_by_role("alert").filter(has_text=problem)).to_be_visible()
    expect(page.locator("#patient-id")).to_be_focused()
    if problem == "Aadhaar":
        sent = [r.url + (r.post_data or "") for r in visitor.requests]
        assert not any("/api/patient" in one and "do=start" in one or typed in one or typed.replace(" ", "") in one for one in sent), "it must not leave the page"


def test_five_wrong_codes_end_that_try(visitor):
    page = visitor.page
    page.goto(CARE)
    page.click("#tab-hospitals")
    page.fill("#patient-id", ASHA)
    page.keyboard.press("Enter")
    code = page.locator(".demo-code b").text_content()
    for _ in range(5):
        page.fill("#patient-code", f"{(int(code) + 1) % 1_000_000:06}")
        with page.expect_response("**/api/patient?do=verify"):
            page.click("#view button:text-is('Sign in')")
        expect(page.get_by_role("alert").filter(has_text="not right")).to_be_visible()
    page.fill("#patient-code", code)
    page.click("#view button:text-is('Sign in')")
    title(page, "Find a hospital near you")
    expect(page.locator("#view")).to_contain_text("Too many wrong codes")


@pytest.mark.parametrize("site", [CARE, PLAIN], ids=["database", "no database"])
def test_from_sign_in_to_the_hospitals_answer(visitor, site):
    page = visitor.page
    sign_in(page, site=site)
    for pin, problem in (("41", "6 digits"), ("999999", "can't find that PIN code")):
        page.fill("#pin", pin)
        page.click("text=Show hospitals")
        expect(page.locator("#pin-problem")).to_contain_text(problem)
    show(page, "411 001")
    title(page, "Hospitals near 411001")
    hospital = page.locator("[data-hospital] h3").first.text_content()
    ask(page, "Knee pain for a week")
    title(page, "Your request is waiting")
    card = page.locator("[data-visit]")
    expect(card).to_contain_text(hospital)
    expect(card).to_contain_text("Waiting for the hospital")
    expect(page.locator("#view")).to_contain_text("no real hospital gets these requests")

    page.reload()  # The session and the request are still there.
    page.click("#tab-hospitals")
    title(page, "Hello, Asha")
    page.click("text=Your visits (1)")
    expect(page.locator("[data-visit]")).to_contain_text("Waiting for the hospital")

    demo_in(page, "hq", "hq", site=site)  # Headquarters answers for the listed hospitals.
    page.get_by_role("button", name="Answer Asha Patil").click()
    answer = page.locator("dialog[open]")
    expect(answer).to_contain_text("Knee pain for a week")
    answer.locator("select").select_option("10:30")
    answer.get_by_role("button", name="Confirm this time").click()
    page.locator("nav [data-do=tab]", has_text="Appointments").first.click()
    expect(page.locator("[data-table=requests] tbody tr")).to_contain_text("10:30")
    page.goto(site)
    page.click("#tab-hospitals")
    page.click("text=Your visits (1)")
    expect(page.locator("[data-visit]")).to_contain_text("Booked at 10:30")
    page.click("text=Cancel this visit")
    expect(page.locator("[data-visit]")).to_contain_text("You withdrew this")

    page.click("#sign")
    title(page, "Find a hospital near you")
    assert "Asha Patil" not in page.locator("#view h1, .who").all_text_contents()
    page.reload()
    page.click("#tab-hospitals")
    title(page, "Find a hospital near you")


def test_headquarters_can_say_no(visitor):
    page = visitor.page
    sign_in(page)
    show(page)
    ask(page)
    title(page, "Your request is waiting")
    desk = visitor.context.new_page()
    demo_in(desk, "hq", "hq")
    desk.get_by_role("button", name="Answer Asha Patil").click()
    desk.click("dialog >> text=Decline")
    expect(desk.locator(".toasts")).to_contain_text("Declined.")
    page.bring_to_front()
    page.evaluate("dispatchEvent(new Event('focus'))")  # What a visitor's return to the tab does.
    expect(page.locator("[data-visit]")).to_contain_text("The hospital said no")


def test_two_browsers_with_the_same_id_see_only_their_own_visits(chrome, visitor):
    sign_in(visitor.page)
    show(visitor.page)
    ask(visitor.page)
    title(visitor.page, "Your request is waiting")
    other = chrome.new_context()
    page = other.new_page()
    sign_in(page)
    expect(page.locator("text=Your visits (")).to_have_count(0)
    demo_in(page, "hq", "hq")
    page.locator("nav [data-do=tab]", has_text="Appointments").first.click()
    expect(page.locator("[data-table=requests]")).to_contain_text("No requests.")
    other.close()


def test_searching_choosing_a_doctor_and_showing_more(visitor):
    page = visitor.page
    sign_in(page)
    show(page, "560001")
    assert page.locator("[data-hospital]").count() == 8
    page.click("text=Show more")
    assert page.locator("[data-hospital]").count() == 20
    page.select_option("#department", "eyes")
    expect(page.locator("#hospital-rows h2")).to_contain_text("for this within 20 km")
    expect(page.locator("[data-hospital]").first).to_contain_text("matches: eye doctor")
    page.locator("#search").press_sequentially("eye")
    expect(page.locator("#search")).to_be_focused()
    for name in page.locator("[data-hospital] h3").all_text_contents():
        assert "eye" in name.lower()
    page.fill("#search", "zzzz")
    expect(page.locator("#hospital-rows")).to_contain_text("No hospital here is called")


def test_the_map_shows_the_hospitals_and_a_click_finds_one_in_the_list(visitor):
    page = visitor.page
    sign_in(page)
    show(page)
    expect(page.locator("body")).to_have_class(re.compile("nationwide"))
    page.wait_for_timeout(2500)
    shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    pins = [(x, y) for x in range(540, 1300, 2) for y in range(110, 800, 2) if shot.getpixel((x, y)) == (0, 104, 214)]
    assert len(pins) > 40, "blue pins on the map, even without the map tiles"
    for x, y in pins[:: max(len(pins) // 12, 1)]:
        page.mouse.click(x, y)
        page.wait_for_timeout(150)
        if page.locator("[data-hospital].on").count():
            break
    expect(page.locator("[data-hospital].on")).to_be_visible()
    page.click("#zoom-in")
    page.click("#tab-find")
    expect(page.locator("body")).not_to_have_class(re.compile("nationwide"))
    title(page, "Hello, Asha")  # The clinics' journey is as it was.


def test_an_urgent_note_shows_112_and_sends_nothing(visitor):
    page = visitor.page
    sign_in(page)
    show(page)
    ask(page, "I have severe chest pain")
    expect(page.locator("#sos-title")).to_be_visible()
    assert not any("do=request" in r.url for r in visitor.requests)


def test_a_lost_connection_is_explained_and_can_be_tried_again(visitor):
    page = visitor.page
    page.route("**/api/patient?do=me", lambda route: route.abort())
    page.goto(CARE)
    page.click("#tab-hospitals")
    title(page, "This page didn't load")
    page.unroute("**/api/patient?do=me")
    page.get_by_role("button", name="Try again").click()
    title(page, "Find a hospital near you")
    visitor.context.set_offline(True)
    page.click("text=Continue as a demo patient")
    expect(page.get_by_role("alert").filter(has_text="could not reach the website")).to_be_visible()
    visitor.context.set_offline(False)
    page.click("text=Continue as a demo patient")
    title(page, "Hello, Asha")
    page.route("**/data/india/**", lambda route: route.abort())
    page.click("text=Show hospitals")
    expect(page.locator("#pin-problem")).to_contain_text("didn't load")
    page.unroute("**/data/india/**")
    show(page)


def test_an_ended_session_asks_to_sign_in_again(visitor):
    page = visitor.page
    sign_in(page)
    show(page)
    page.locator("[data-hospital] .button").first.click()
    visitor.context.clear_cookies()
    page.click("text=Send request")
    title(page, "Find a hospital near you")
    expect(page.locator("#view")).to_contain_text("Your session has ended")


def test_the_whole_visit_by_keyboard_on_a_small_phone(chrome, db):
    context = chrome.new_context(viewport={"width": 360, "height": 740}, has_touch=True)
    page = context.new_page()

    def tab_to(name, role="button"):
        for _ in range(60):
            page.keyboard.press("Tab")
            focused = page.evaluate("document.activeElement === document.body ? ['', ''] : [document.activeElement.textContent.trim() || document.activeElement.id, document.activeElement.id]")
            if name in focused[0] or focused[1] == name:
                return
        raise AssertionError(f"Tab never reached {name}")

    page.goto(CARE)
    tab_to("Hospitals")
    page.keyboard.press("Enter")
    title(page, "Find a hospital near you")
    tab_to("patient-id")
    page.keyboard.type(ASHA)
    page.keyboard.press("Enter")
    title(page, "Enter your code")
    tab_to("Use this code")
    page.keyboard.press("Enter")
    title(page, "Hello, Asha")
    tab_to("Show hospitals")
    page.keyboard.press("Enter")
    title(page, "Hospitals near 415001")
    tab_to("Ask for a visit")
    page.keyboard.press("Enter")
    title(page, "Ask for a visit")
    tab_to("Send request")
    page.keyboard.press("Enter")
    title(page, "Your request is waiting")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "nothing is wider than the phone"
    context.close()


def test_news_that_draws_the_page_again_leaves_the_focus_on_the_forms_button(visitor):
    page = visitor.page
    page.goto(CARE)
    page.click("#tab-hospitals")
    sign_in(page)
    title(page, "Hello, Asha")

    def with_news(route):
        answer = route.fetch()
        news = {"id": "r1", "status": "waiting", "hospital": {"id": "n1", "name": "Test"}, "department": "general", "day": "2027-01-04", "part": "morning"}
        route.fulfill(response=answer, json=answer.json() | {"requests": [news]})

    page.route("**/api/patient?do=me", with_news)
    page.focus("text=Show hospitals")
    page.evaluate("dispatchEvent(new Event('focus'))")
    expect(page.locator("#view")).to_contain_text("Your visits")
    assert page.evaluate("document.activeElement.textContent") == "Show hospitals"


# ---- The assistant ----
def finding(department="bones", **more):
    return ScriptedModel(**({
        "guide": [("doctor_finder", {"request": "My knee has hurt for a week."}), lambda r: r[-1] if isinstance(r[-1], str) else json.dumps(r[-1])],
        "doctor": [("website_find_doctor", {"department": department}), lambda r: r[-1]["result"].get("say_this") or r[-1]["result"]["reason"]],
    } | more))


def visit_at_first(results):
    answer = results[-1]["result"]
    return ("website_request_visit", {"hospital_id": answer["hospitals"][0]["hospital_id"], "department": "bones", "day": answer["today"], "part": "morning"})


def test_the_assistant_suggests_a_doctor_and_hospitals_without_private_details(visitor):
    page = visitor.page
    sign_in(page)
    show(page)
    visitor.use_model(model := finding())
    page.fill("#case-text", "My knee has hurt for a week.")
    page.click(".case .button")
    expect(visitor.replies().last).to_contain_text("people usually see: Bones and joints")
    expect(visitor.replies().last).to_contain_text("Please call before you go")
    sent = json.dumps([m for r in model.requests for m in r["messages"]], ensure_ascii=False)
    for word in ("Asha", ASHA, ASHA.replace("-", ""), "O+", "Blood"):
        assert word not in sent, word
    assert not any("do=request" in r.url for r in visitor.requests), "a question sends nothing"


@pytest.mark.parametrize("yes", [True, False])
def test_the_assistant_asks_before_it_sends_a_request(visitor, yes):
    page = visitor.page
    sign_in(page)
    visitor.open()
    page.click("#tab-hospitals")
    title(page, "Hello, Asha")
    visitor.use_model(finding(doctor=[("website_find_doctor", {"department": "bones"}), visit_at_first, lambda r: json.dumps(r[-1])]))
    visitor.say("Ask the nearest one for a visit this morning")
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text("Send this request?")
    expect(dialog).to_contain_text("booked only when the hospital accepts")
    expect(dialog).to_contain_text("Bones and joints")
    assert not any("do=request" in r.url for r in visitor.requests)
    dialog.get_by_role("button", name="Yes, send it" if yes else "Not now").click()
    if yes:
        title(page, "Your request is waiting")
        expect(visitor.replies().last).to_contain_text("NOT booked")
        # The page says it too, because a model can forget it.
        expect(page.locator("#assistant-status")).to_have_text("Your request is waiting for the hospital. It is not booked until they accept.")
    else:
        expect(visitor.replies().last).to_contain_text("You chose Not now, so nothing was sent to the hospital.")
        expect(page.locator("#assistant-status")).to_have_text("You chose Not now, so nothing was sent to the hospital.")
        assert not any("do=request" in r.url for r in visitor.requests)


def test_an_invented_hospital_is_refused_before_the_visitor_is_asked(visitor):
    page = visitor.page
    sign_in(page)
    visitor.use_model(finding(doctor=[("website_request_visit", {"hospital_id": "n999", "department": "bones", "day": "2030-01-01", "part": "morning"}), lambda r: str(r[-1])]))
    visitor.say("Book the Dream Hospital")
    expect(visitor.replies().last).to_contain_text("not in the last list")
    expect(page.locator("dialog.review")).to_have_count(0)


def test_before_sign_in_the_assistant_names_the_doctor_and_asks_to_sign_in(visitor):
    visitor.open().use_model(finding())
    visitor.say("My knee has hurt for a week")
    expect(visitor.replies().last).to_contain_text("One press opens a demo patient")


def test_an_id_number_in_the_chat_is_not_sent(visitor):
    visitor.open().use_model(model := finding())
    visitor.say(f"My ID is {ASHA}")
    expect(visitor.page.locator("#assistant-stopped")).to_be_visible()
    assert model.requests == []


def test_signing_out_clears_the_chat(visitor):
    page = visitor.page
    sign_in(page)
    visitor.use_model(finding())
    visitor.say("My knee has hurt for a week")
    expect(visitor.replies().last).to_contain_text("Bones and joints")
    page.click("#assistant-close")
    page.click("#sign")
    title(page, "Find a hospital near you")
    expect(page.locator("#ns-msgs")).not_to_contain_text("knee")
