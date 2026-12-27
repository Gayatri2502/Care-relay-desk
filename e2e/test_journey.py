"""The page itself: the journey, the clinic's window, lost replies and the real map."""

import re

from playwright.sync_api import expect

from conftest import CARE, CLINIC, SERVICE


def compare(visitor):
    visitor.open()
    visitor.page.click("text=Find my clinic")
    expect(visitor.page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    return visitor.page


def open_booking(visitor):
    page = compare(visitor)
    with page.expect_popup() as popup:
        page.click("text=Book 10:35 at Clinic B")
    window = popup.value
    expect(window.locator("h1")).to_have_text("Confirm 10:35")
    return page, window


def test_the_whole_journey_books_in_the_database(visitor, db):
    page, window = open_booking(visitor)
    assert db.execute("SELECT status FROM bookings").fetchall() == [("held",)]
    window.fill("#name", "Test Visitor")
    window.click("text=Confirm booking")
    expect(window.locator("h1")).to_have_text("Booked for 10:35")
    reference = window.locator(".reference").text_content()
    window.click("text=Go back")
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")
    expect(page.locator("#view")).to_contain_text(reference)
    assert db.execute("SELECT status, reference FROM bookings").fetchall() == [("confirmed", reference)]
    with page.expect_popup():
        page.click("text=Check with the clinic")
    expect(page.locator("#view")).to_contain_text("the clinic has your booking")
    sent = " ".join(r.url + (r.post_data or "") for r in visitor.to(CLINIC) + visitor.to(SERVICE))
    assert "Asha" not in sent and "Satara" not in sent and "Test" not in sent.replace("Test%20", "Test")
    assert visitor.problems == []


def test_nothing_reaches_the_clinics_before_the_visitor_agrees(visitor):
    page = visitor.open().page
    expect(page.locator("#view")).to_contain_text("We won't tell them anything about you")
    page.click("text=Show clinics without asking")
    expect(page.locator("#view h1")).to_have_text("Clinics near you")
    assert visitor.to(CLINIC) == []


def test_a_reply_lost_after_the_booking_is_found_again(visitor, db):
    page, window = open_booking(visitor)
    # The service books the slot, but its answer never reaches the window.
    window.route(f"{SERVICE}/bookings", lambda route: (route.fetch(), route.abort()))
    window.fill("#name", "Test Visitor")
    window.click("text=Confirm booking")
    expect(window.locator("h1")).to_have_text("Booked for 10:35")
    assert db.execute("SELECT count(*) FROM bookings WHERE status = 'confirmed'").fetchone() == (1,)
    expect(page.locator("#view h1")).to_have_text("You're booked at Clinic B")


def test_a_service_that_stops_gives_unknown_and_no_second_booking(visitor, db):
    page, window = open_booking(visitor)
    window.route(re.compile(re.escape(SERVICE)), lambda route: route.abort())
    window.fill("#name", "Test Visitor")
    window.click("text=Confirm booking")
    expect(window.locator("h1")).to_have_text("We don't know yet")
    window.close()
    expect(page.locator("#view h1")).to_have_text("Let's check your booking")
    expect(page.locator("#view")).to_contain_text("Please don't book again")
    with page.expect_popup():
        page.click("text=Check with the clinic")
    expect(page.locator("#view h1")).to_have_text("You don't have a booking yet")


def test_closing_the_window_frees_the_slot_at_once(visitor, db):
    page, window = open_booking(visitor)
    window.close(run_before_unload=False)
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
    page = visitor.open().page
    page.route(f"{CLINIC}/**", lambda route: route.abort())
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("The clinics aren't answering", timeout=20_000)
    page.unroute(f"{CLINIC}/**")
    page.click("text=Try again")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")


def test_a_clinic_file_in_the_wrong_format_is_not_used(visitor):
    page = visitor.open().page
    page.route(f"{CLINIC}/data/availability.json", lambda route: route.fulfill(
        path="web/shared/examples/availability.invalid.json", headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}))
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("The clinics aren't answering", timeout=20_000)


def test_both_sites_show_the_same_time_and_now_puts_it_back(visitor):
    page = compare(visitor)
    page.click("text=In 5 min")
    expect(page.locator("#leave-5")).to_have_attribute("aria-pressed", "true")
    with page.expect_popup() as popup:
        page.click("text=Book 10:35 at Clinic B")
    expect(popup.value.locator("[data-demo-time]")).to_have_text("10:15")
    popup.value.close()
    page.click("text=In 20 min")
    expect(page.locator("#view h1")).to_have_text("No clinic can see you before 11:00")
    page.click("#leave-0")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")


def test_a_patient_never_sees_a_key_or_a_technical_control(visitor):
    page = visitor.open().page
    page.click("#assistant-open")
    text = page.locator("body").inner_text().lower()
    for word in ("api", "key", "llm", "model", "developer mode", "website actions", "fictional", "simulat"):
        assert not re.search(rf"\b{word}", text), word
    assert page.locator("input[type=password]:visible").count() == 0
    page.goto(f"{CARE}/?inspect=1")
    expect(page.locator(".ns-settings")).to_be_visible()


def test_with_no_key_on_the_server_the_page_works_without_an_assistant(visitor):
    page = visitor.page
    page.route("**/api/models", lambda route: route.fulfill(status=503, body="off"))
    page.goto(CARE)
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    page.wait_for_timeout(1000)
    assert not page.locator("#assistant-open").is_visible()


def test_the_real_map_lists_real_hospitals_and_books_none(visitor):
    page = visitor.open().page
    page.click("#tab-hospitals")
    expect(page.locator("#view h1")).to_have_text("Hospitals near Satara")
    expect(page.locator("#view h2")).to_have_text("85 within 20 km, shortest drive first")
    page.click("label:has-text('Medha')")
    expect(page.locator("#view h1")).to_have_text("Hospitals near Medha")
    first = page.locator("[data-hospital]").first
    expect(first).to_contain_text("Rural Hospital, Medha")
    page.locator("[data-hospital]").nth(5).hover()
    assert page.locator("#map .route").get_attribute("d").startswith("M")
    for _ in range(2):  # The licence needs the credit in view, with the assistant open or closed.
        on_top = page.evaluate("""() => { const c = document.querySelector("#map-tools .credit"), b = c.getBoundingClientRect();
            return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === c; }""")
        assert on_top
        page.click("#assistant-close") if page.locator("#assistant").is_visible() else page.click("#assistant-open")
    page.click("#zoom-in")
    page.click("text=Show all 21")
    assert page.locator("[data-hospital]").count() == 21
    assert page.locator("#view [data-do=book]").count() == 0
    page.click("#tab-find")
    expect(page.locator("#view h1")).to_have_text("Hello, Asha")
    assert visitor.to(CLINIC) == [] and visitor.problems == []


def test_the_journey_works_by_keyboard_on_a_small_phone(chrome, db):
    context = chrome.new_context(viewport={"width": 360, "height": 640})
    page = context.new_page()
    page.goto(CARE)
    page.wait_for_selector("text=Find my clinic")
    for name in ("Find my clinic", "Book 10:35 at Clinic B"):
        button = page.get_by_role("button", name=name)
        button.wait_for()
        for _ in range(40):
            page.keyboard.press("Tab")
            if button.evaluate("(b) => b === document.activeElement"):
                break
        else:
            raise AssertionError(f"Tab never reaches {name}")
        if name.startswith("Book"):
            with page.expect_popup():
                page.keyboard.press("Enter")
        else:
            page.keyboard.press("Enter")
    assert page.evaluate("document.documentElement.scrollWidth") <= 360
    context.close()
