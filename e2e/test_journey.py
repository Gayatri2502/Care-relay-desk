"""The page itself: the journey, the clinic's pop-up, lost replies and the real map."""

import re

import pytest
from playwright.sync_api import expect

from conftest import CARE, CLINIC, CLINICS, SERVICE, inside, open_patient, reach


def compare(visitor):
    visitor.sign_in()
    visitor.page.click("text=Find my clinic")
    expect(visitor.page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    return visitor.page


def open_booking(visitor):
    page = compare(visitor)
    page.click("text=Book 10:35 at Clinic B")
    window = inside(page)
    expect(window.locator("h1")).to_have_text("Confirm 10:35")
    reach(page, window.locator("text=Confirm booking"))
    return page, window


def test_the_whole_journey_books_in_the_database(visitor, db):
    page, window = open_booking(visitor)
    assert db.execute("SELECT status FROM bookings").fetchall() == [("held",)]
    window.locator("#name").fill("Test Visitor")
    window.locator("text=Confirm booking").click()
    expect(window.locator("h1")).to_have_text("Booked for 10:35")
    reference = window.locator(".reference").text_content()
    window.locator("text=Go back").click()
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")
    expect(page.locator("#view")).to_contain_text(reference)
    assert db.execute("SELECT status, reference FROM bookings").fetchall() == [("confirmed", reference)]
    page.click("text=Check with the clinic")
    inside(page).locator("text=Go back").click()
    expect(page.locator("#view")).to_contain_text("the clinic has your booking")
    sent = " ".join(r.url + (r.post_data or "") for r in visitor.to(CLINIC) + visitor.to(SERVICE))
    assert not any(word in sent for word in ("Asha", "Satara", "Shelar", "17.68", "415001")) and "Test" not in sent.replace("Test%20", "Test")
    assert visitor.problems == []


def test_nothing_reaches_the_clinics_before_the_visitor_agrees(visitor):
    page = visitor.sign_in().page
    expect(page.locator("#view")).to_contain_text("We won't tell them anything about you")
    page.click("text=Show clinics without asking")
    expect(page.locator("#view h1")).to_have_text("Clinics near you")
    assert visitor.to(CLINIC) == []


def test_a_reply_lost_after_the_booking_is_found_again(visitor, db):
    page, window = open_booking(visitor)
    # The service books the slot, but its answer never reaches the window.
    page.route(f"{SERVICE}/bookings", lambda route: (route.fetch(), route.abort()))
    window.locator("#name").fill("Test Visitor")
    window.locator("text=Confirm booking").click()
    expect(window.locator("h1")).to_have_text("Booked for 10:35")
    assert db.execute("SELECT count(*) FROM bookings WHERE status = 'confirmed'").fetchone() == (1,)
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")


def test_a_service_that_stops_gives_unknown_and_no_second_booking(visitor, db):
    page, window = open_booking(visitor)
    page.route(re.compile(re.escape(SERVICE)), lambda route: route.abort())
    window.locator("#name").fill("Test Visitor")
    window.locator("text=Confirm booking").click()
    expect(window.locator("h1")).to_have_text("We don't know yet")
    page.click(".clinic-frame >> text=Close")
    page.unroute(re.compile(re.escape(SERVICE)))
    expect(page.locator("#view h1")).to_have_text("Let's check your booking")
    expect(page.locator("#view")).to_contain_text("Please don't book again")
    page.click("text=Check with the clinic")
    inside(page).locator("text=Go back").click()
    expect(page.locator("#view h1")).to_have_text("You don't have a booking yet")


def test_closing_the_pop_up_frees_the_slot_at_once(visitor, db):
    page, window = open_booking(visitor)
    page.keyboard.press("Escape")
    expect(page.locator("#view .notice")).to_contain_text("Nothing was booked")
    page.wait_for_timeout(500)
    assert db.execute("SELECT status FROM bookings").fetchall() == [("cancelled",)]


def test_two_tabs_race_for_one_slot(visitor, db):
    page, _ = open_booking(visitor)
    code = db.execute("SELECT code FROM bookings").fetchone()[0]
    second = visitor.context.new_page()
    second.goto(f"{CLINIC}/book.html?slot=B-1035&code={code}")
    expect(second.locator("h1")).to_have_text("This time is taken")


def test_offline_clinics_say_so(visitor):
    page = visitor.sign_in().page
    page.route(f"{CLINIC}/**", lambda route: route.abort())
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("The clinics aren't answering", timeout=20_000)
    page.unroute(f"{CLINIC}/**")
    page.click("text=Try again")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")


def test_a_clinic_file_in_the_wrong_format_is_not_used(visitor):
    page = visitor.sign_in().page
    page.route(f"{CLINIC}/data/availability.json", lambda route: route.fulfill(
        path="web/shared/examples/availability.invalid.json", headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}))
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("The clinics aren't answering", timeout=20_000)


def test_both_sites_show_the_same_time_and_now_puts_it_back(visitor):
    page = compare(visitor)
    page.click("text=In 5 min")
    expect(page.locator("#leave-5")).to_have_attribute("aria-pressed", "true")
    page.click("text=Book 10:35 at Clinic B")
    expect(inside(page).locator("[data-demo-time]")).to_have_text("10:15")
    page.keyboard.press("Escape")
    page.click("text=In 20 min")
    expect(page.locator("#view h1")).to_have_text("No clinic can see you before 11:00")
    page.click("#leave-0")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")


def test_a_patient_never_sees_a_key_or_a_technical_control(visitor):
    page = visitor.sign_in().page
    page.click("#assistant-open")
    text = page.locator("body").inner_text().lower()
    for word in ("api", "key", "llm", "model", "developer mode", "website actions", "fictional", "simulat"):
        assert not re.search(rf"\b{word}", text), word
    expect(page.locator("input[type=password]:visible")).to_have_count(0)
    page.goto(f"{CARE}/?inspect=1")
    expect(page.locator(".ns-settings")).to_be_visible()


def test_with_no_key_on_the_server_the_page_works_without_an_assistant(visitor):
    page = visitor.page
    page.route("**/api/models", lambda route: route.fulfill(status=503, body="off"))
    page.goto(CLINICS)
    open_patient(page)
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    page.wait_for_timeout(1000)
    assert not page.locator("#assistant-open").is_visible()


def test_the_map_credit_stays_in_view_on_both_maps(visitor):
    """The licences need it, with the assistant open or closed."""
    page = visitor.sign_in().page
    expect(page.locator(".toasts > *")).to_have_count(0, timeout=20_000)  # Small news covers it for a moment.

    def credit_is_on_top():
        return page.evaluate("""() => [...document.querySelectorAll("#map-tools .credit a")].filter((a) => a.checkVisibility()).map((a) => {
            const box = a.getBoundingClientRect();
            return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === a && a.textContent; })""")

    osm = "© OpenStreetMap contributors"
    for expected in ([osm], ["OpenFreeMap", "© OpenMapTiles", osm]):
        for _ in range(2):
            assert credit_is_on_top() == expected
            page.click("#assistant-close") if page.locator("#assistant").is_visible() else page.click("#assistant-open")
        if expected == [osm]:
            page.click("#tab-hospitals")
            page.click("text=Show hospitals")
            page.wait_for_selector("[data-hospital]")
    assert visitor.to(CLINIC) == []


def test_the_journey_works_by_keyboard_on_a_small_phone(chrome, db):
    context = chrome.new_context(viewport={"width": 360, "height": 640})
    page = context.new_page()
    page.goto(CLINICS)
    page.wait_for_selector("text=Continue as a demo patient")
    for name in ("Continue as a demo patient", "Find my clinic", "Book 10:35 at Clinic B"):
        button = page.get_by_role("button", name=name)
        button.wait_for()
        for _ in range(40):
            page.keyboard.press("Tab")
            if button.evaluate("(b) => b === document.activeElement"):
                break
        else:
            raise AssertionError(f"Tab never reaches {name}")
        if name.startswith("Book"):
            page.keyboard.press("Enter")
            expect(inside(page).locator("h1")).to_have_text("Confirm 10:35")
        else:
            page.keyboard.press("Enter")
    assert page.evaluate("document.documentElement.scrollWidth") <= 360
    context.close()


# ---- One sign-in, ten patients, exact places ----
ANSWERS = [("Asha Patil", "Clinic B can see you at 10:35", "10:18"), ("Rohan Deshmukh", "Clinic B can see you at 10:35", "10:17"), ("Fatima Shaikh", "Clinic B can see you at 10:35", "10:21"),
           ("Arjun Reddy", "Clinic B can see you at 10:35", "10:15"), ("Kavya Nair", "Clinic C can see you at 10:50", "10:12"), ("Imran Qureshi", "Clinic C can see you at 10:50", "10:16"),
           ("Meenakshi Iyer", "Clinic D can see you at 10:40", "10:27"), ("Harpreet Singh", "Clinic D can see you at 10:40", "10:19"), ("Ananya Das", "No clinic can see you before 11:00", None),
           ("Vihaan Gowda", "Clinic A can see you at 10:25", "10:12")]


@pytest.mark.parametrize("name,answer,leave", ANSWERS, ids=[name.split()[0] for name, *_ in ANSWERS])
def test_one_press_opens_each_patient_and_finds_the_clinic_from_their_exact_place(visitor, name, answer, leave):
    page = visitor.sign_in(name).page
    expect(page.locator("#view h1")).to_have_text(f"Hello, {name.split()[0]}")
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text(answer)
    if leave:
        expect(page.locator(".best .big")).to_have_text(leave)
        expect(page.locator(".best-facts")).to_contain_text(re.compile(r"\d+ min drive, \d+\.\d km by road"))
        assert page.locator("#map .route").first.get_attribute("d").startswith("M"), "the drive is on the map"
    else:
        expect(page.locator("#view")).to_contain_text("Ask for a call back")
    assert visitor.problems == []


def test_every_tab_has_the_same_one_sign_in(visitor):
    page = visitor.open().page
    expect(page.locator("#view h1")).to_have_text("Find a clinic in time")
    page.click("#tab-hospitals")
    expect(page.locator("#view h1")).to_have_text("Find a hospital near you")
    page.click("#tab-find")
    assert page.locator("text=Find my clinic").count() == 0
    open_patient(page)
    expect(page.locator("#view h1")).to_have_text("Hello, Asha")
    page.click("#tab-hospitals")
    expect(page.locator("#pin")).to_have_value("415001")  # No second sign-in.
    page.click("#tab-book")
    expect(page.locator(".near")).to_contain_text("Shelar Road, Satara")
    page.reload()
    page.click("#tab-find")
    expect(page.locator("text=Find my clinic")).to_be_visible()  # Still signed in.
    page.click("#sign")
    expect(page.locator("#view h1")).to_have_text("Find a clinic in time")
    page.click("#tab-hospitals")
    expect(page.locator("#view h1")).to_have_text("Find a hospital near you")
    page.wait_for_timeout(300)
    assert "Asha" not in page.locator("#map").text_content() and page.locator("#map .you").count() == 0
    assert visitor.to(CLINIC) == []


def test_an_id_and_its_code_sign_in_on_the_book_tab_too(visitor):
    page = visitor.open().page
    page.fill("#patient-id", "00-2026-0539-5955")
    page.keyboard.press("Enter")
    page.click("text=Use this code")
    expect(page.locator("#view h1")).to_have_text("Hello, Kavya")
    expect(page.locator("#sign")).to_have_text("Sign out")
    page.click("#tab-book")
    expect(page.locator(".near")).to_contain_text("Thoseghar Road")
    expect(page.locator(".title-row")).to_contain_text("Kavya Nair")


def switch_to(page, name):
    page.locator("#view [data-do='care.account']").click()
    expect(page.locator("dialog .demo li")).to_have_count(9)
    page.locator("dialog .demo li", has_text=name).get_by_role("button").click()
    expect(page.locator("dialog[open]")).to_have_count(0)


def test_switching_between_patients_keeps_each_ones_booking(visitor):
    page, window = open_booking(visitor)
    window.locator("#name").fill("Test Visitor")
    window.locator("text=Confirm booking").click()
    reference = window.locator(".reference").text_content()
    window.locator("text=Go back").click()
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")
    page.click("#tab-hospitals")
    expect(page.locator("#view h1")).to_have_text("Hello, Asha")
    switch_to(page, "Kavya Nair")
    expect(page.locator("#view h1")).to_have_text("Hello, Kavya")
    expect(page.locator("#pin")).to_have_value("682001")
    page.click("#tab-find")
    expect(page.locator("#view h1")).to_have_text("Hello, Kavya")
    assert reference not in page.content()
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("Clinic C can see you at 10:50")
    page.click("#tab-book")
    switch_to(page, "Asha Patil")
    page.click("#tab-find")
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")
    expect(page.locator("#view")).to_contain_text(reference)
    assert [p for p in visitor.problems if "ERR_FAILED" not in p] == []  # The map tiles are off in these tests.


def type_pin(page, pin):
    page.click("#view [data-do='care.choosePlace']")
    page.fill("dialog [name=pin]", pin)
    page.click("text=Use this PIN code")


def test_a_pin_code_moves_the_start_and_far_away_leads_to_hospitals(visitor):
    page = visitor.sign_in().page
    type_pin(page, "41")
    expect(page.locator("dialog[open]")).to_contain_text("6 digits")
    page.fill("dialog [name=pin]", "415501")
    page.click("text=Use this PIN code")
    expect(page.locator(".near")).to_contain_text("415501")
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("Clinic D can see you at 10:40")
    page.click("#view [data-do='care.choosePlace']")
    page.click("dialog >> text=Back to Shelar Road, Satara")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    type_pin(page, "560001")
    expect(page.locator("#view")).to_contain_text("560001 shares its times with us yet")
    assert page.locator("[data-do=book]").count() == 0
    page.click("text=See hospitals there")
    expect(page.locator("#view h1")).to_have_text("Hospitals near 560001")
    expect(page.locator("[data-hospital]").first).to_be_visible()


def test_a_press_on_the_map_works_the_answer_out_again(visitor):
    page = compare(visitor)
    page.wait_for_timeout(1000)  # The map glides to its place.
    # A place 1 km east of Clinic A, in kilometres from the middle of Satara.
    spot = page.evaluate("""() => { const [x, y, s] = document.querySelector("#map [data-world]").getAttribute("transform").match(/-?[\\d.]+/g).map(Number);
        return [x + 2.3 * s, y - 3.3 * s]; }""")
    page.mouse.click(*spot)
    expect(page.locator("#view h1")).to_have_text("Clinic A can see you at 10:25")
    expect(page.locator(".toasts")).to_contain_text("You now start from")
    place = page.locator(".near b").text_content()
    page.click("#tab-book")
    expect(page.locator(".near b")).to_have_text(place)
    assert not any("lat" in (r.post_data or "") or "17.6" in r.url for r in visitor.requests), "the place never leaves the page"


def test_a_press_on_the_book_tabs_map_moves_the_start_there(visitor):
    page = visitor.sign_in(url=CARE).page
    expect(page.locator(".near")).to_contain_text("Shelar Road, Satara")
    expect(page.locator("#view")).to_contain_text("Drives follow the actual roads", timeout=15_000)
    page.wait_for_timeout(2500)
    before = page.locator("[data-provider] .num").all_text_contents()
    page.mouse.click(1330, 250)
    expect(page.locator(".toasts")).to_contain_text("You now start from")
    expect(page.locator(".near")).not_to_contain_text("Shelar Road")
    assert page.locator("[data-provider] .num").all_text_contents() != before
    page.click("#view [data-do='care.choosePlace']")
    page.click("dialog >> text=Back to Shelar Road, Satara")
    expect(page.locator(".near")).to_contain_text("Shelar Road, Satara")


def test_a_road_map_that_does_not_load_says_so(visitor):
    page = visitor.page
    page.route("**/data/roads.json", lambda route: route.abort())
    visitor.sign_in()
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("We can't work out your drive")
    page.click("#tab-book")
    expect(page.locator("#view")).to_contain_text("estimates from the distance")
    page.click("#tab-find")
    page.click("text=Find my clinic")
    page.unroute("**/data/roads.json")
    page.click("text=Try again")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
