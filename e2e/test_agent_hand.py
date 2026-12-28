"""The assistant's own pointer: it searches, books and moves a visit on the page, stops at once,
and shows the 112 panel."""

import re

import pytest
from playwright.sync_api import expect

from conftest import CARE, ScriptedModel, demo_in


BOOK = ("website_book_care", {"provider": "soonest", "department": "skin"})


def asks(*guide):
    """The AI model is asked once: it only picks what to do. A second call would fail the test."""
    return ScriptedModel(guide=list(guide))


def written(visitor, word="request"):
    return [r for r in visitor.to(f"{CARE}/api/care") if f'"do":"{word}"' in (r.post_data or "")]


def real_problems(visitor):
    """The tests block the map tiles, and Chrome reports each one."""
    return [text for text in visitor.problems if "net::ERR_FAILED" not in text]


def watch(page):
    """Notes each place where the pointer went, with its words."""
    page.evaluate("""() => { window.seen = []; new MutationObserver(() => {
      const text = document.querySelector('.agent-label')?.textContent;
      if (text && window.seen.at(-1) !== text) window.seen.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true }); }""")


HAND = ".agent-hand:popover-open"


def test_one_ai_call_finds_the_nearest_place_and_a_yes_books_it(visitor):
    """The whole job: a question, the pointer on the open times of the nearest place, a yes, and a visit."""
    page = visitor.page
    demo_in(page)
    visitor.use_model(model := asks(("website_find_care", {"department": "skin", "by": "nearest"})))
    watch(page)
    visitor.say("I have a rash. Who is the nearest that can see me?")
    expect(visitor.replies().last).to_contain_text("Shall I book", timeout=20_000)
    expect(page.locator(HAND)).to_have_count(0)
    expect(page.locator("#ns-msgs").get_by_role("button", name=re.compile("Show other times"))).to_be_visible()
    visitor.say("Yes, please book it.")
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text("Book this visit?")
    time = dialog.locator("dt:text-is('When') + dd").inner_text()
    # The visitor sees the time that the pointer chose, before they say yes.
    chosen = page.locator('dialog[open]:not(.review) [data-do="care.chooseSlot"][aria-pressed="true"]')
    assert chosen.inner_text().strip()[:5] in time
    assert not written(visitor)
    dialog.get_by_role("button", name="Yes, book it").click()
    expect(visitor.replies().last).to_contain_text(re.compile("booked and confirmed|I sent your request"), timeout=20_000)
    expect(visitor.replies().last).to_contain_text(time[-5:])
    seen = page.evaluate("window.seen")
    for word in ("Type of care: Skin doctor", "This time", "Here is your visit"):
        assert word in seen, seen
    assert len(written(visitor)) == 1 and len(model.requests) == 1
    assert real_problems(visitor) == []


def test_somebody_who_is_not_signed_in_gets_the_whole_way_with_one_ai_call(visitor):
    page = visitor.page
    visitor.open().use_model(model := asks(("website_book_care", {"provider": "nearest", "department": "general"})))
    visitor.say("Book me the nearest doctor, I have a fever")
    page.locator("dialog.review[open]").get_by_role("button", name="Yes, open one").click()
    dialog = page.locator("dialog.review[open]", has_text="Book this visit?")
    expect(dialog).to_be_visible(timeout=20_000)
    dialog.get_by_role("button", name="Yes, book it").click()
    expect(visitor.replies().last).to_contain_text("under My visits", timeout=20_000)
    assert len(written(visitor)) == 1 and len(model.requests) == 1


def test_a_no_to_the_demo_patient_ends_it(visitor):
    page = visitor.page
    visitor.open().use_model(model := asks(BOOK, "Nobody is signed in, so I cannot book yet."))
    visitor.say("Book the soonest skin doctor")
    page.locator("dialog.review[open]").get_by_role("button", name="Not now").click()
    expect(visitor.replies().last).to_contain_text("Nobody is signed in")
    expect(page.locator("#sign")).to_have_text("Sign in")
    assert len(model.requests) == 2 and not written(visitor)  # The model hears of the no, and nothing else runs.


def test_the_buttons_under_an_answer_show_times_and_book_one(visitor):
    page = visitor.page
    demo_in(page)
    visitor.use_model(model := asks(("website_find_care", {"department": "skin"})))
    visitor.say("Who can see my rash?")
    chat = page.locator("#ns-msgs")
    chat.get_by_role("button", name=re.compile("Show other times")).click(timeout=20_000)
    expect(visitor.replies().last).to_contain_text("Which time shall I book?", timeout=20_000)
    time = chat.get_by_role("button", name=re.compile(r"\d\d:\d\d$")).last
    words = time.inner_text().strip()
    time.click()
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text(words, timeout=20_000)
    dialog.get_by_role("button", name="Yes, book it").click()
    expect(visitor.replies().last).to_contain_text("under My visits", timeout=20_000)
    assert len(written(visitor)) == 1 and len(model.requests) == 1


def test_in_marathi_the_model_writes_the_answer(visitor):
    demo_in(visitor.page)
    visitor.use_model(model := asks(("website_find_care", {"department": "skin"}), "उत्तर मराठीत आहे."))
    visitor.say("मला अंगावर पुरळ आले आहे. मला कोण लवकर तपासेल?")
    expect(visitor.replies().last).to_contain_text("उत्तर मराठीत आहे.", timeout=20_000)
    assert len(model.requests) == 2


def test_the_pointer_books_in_one_message_and_gives_the_page_back(visitor):
    page = visitor.page
    demo_in(page)
    visitor.use_model(model := asks(BOOK))
    watch(page)
    visitor.say("Book the soonest skin doctor")
    expect(page.locator(HAND)).to_be_visible()
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text("Book this visit?")
    expect(page.locator(".agent-bar")).to_contain_text("Your turn")
    assert not written(visitor)
    dialog.get_by_role("button", name="Yes, book it").click()
    expect(visitor.replies().last).to_contain_text("under My visits", timeout=20_000)  # Confirmed at once, or asked for: the time of day decides who is soonest.
    seen = page.evaluate("window.seen")
    for word in ("Type of care: Skin doctor", "This time", "Done", "Here is your visit"):
        assert word in seen, seen
    assert len(written(visitor)) == 1 and len(model.requests) == 1
    expect(page.locator(HAND)).to_have_count(0)
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(page.locator("body")).not_to_have_class(re.compile("agent-"))
    assert len(visitor.context.pages) == 1
    assert real_problems(visitor) == []


def test_a_no_closes_the_pop_up_and_books_nothing(visitor):
    page = visitor.page
    demo_in(page)
    visitor.use_model(asks(BOOK, "Your visit is booked."))  # A model may claim it. The page's own words win.
    visitor.say("Book the soonest skin doctor")
    page.locator("dialog.review[open]").get_by_role("button", name="Not now").click()
    expect(visitor.replies().last).to_contain_text("You chose Not now, so nothing was booked.")
    expect(page.locator("dialog[open]")).to_have_count(0)
    assert not written(visitor)


def test_it_moves_a_visit_only_after_a_yes(visitor):
    page = visitor.page
    demo_in(page)
    visitor.use_model(model := asks(("website_move_care", {"visit": "next", "day": "tomorrow", "part": "afternoon"})))
    visitor.say("Move my visit to tomorrow afternoon")
    dialog = page.locator("dialog.review[open]")
    expect(dialog).to_contain_text("Change this appointment?")
    expect(dialog).to_contain_text("New time")
    assert not written(visitor, "move")
    dialog.get_by_role("button", name="Yes, change it").click()
    expect(visitor.replies().last).to_contain_text("is moved to tomorrow", timeout=20_000)
    assert len(model.requests) == 1
    expect(page.locator(HAND)).to_have_count(0)
    assert real_problems(visitor) == []


@pytest.mark.parametrize("how", ["button", "escape", "page"])
def test_the_visitor_can_stop_it_before_anything_is_booked(visitor, how):
    page = visitor.page
    demo_in(page)
    visitor.use_model(asks(BOOK))
    visitor.say("Book the soonest skin doctor")
    page.locator("dialog.review[open]").get_by_role("button", name="Yes, book it").click()
    expect(page.locator("body.agent-driving dialog[open]:not(.review)")).to_be_visible()
    if how == "escape":
        page.keyboard.press("Escape")
    else:
        box = page.locator(".agent-bar button" if how == "button" else ".agent-bar p").bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(visitor.replies().last).to_contain_text("I stopped, and nothing was booked", timeout=20_000)
    expect(page.locator(HAND)).to_have_count(0)
    page.wait_for_timeout(800)
    assert not written(visitor)


def test_a_danger_message_opens_112_with_a_call_button_that_the_visitor_presses(visitor):
    visitor.sign_in().use_model(model := ScriptedModel(guide=[]))
    page = visitor.page
    visitor.say("My father has chest pain and can't breathe")
    call = page.locator("#sos-call")
    expect(call).to_be_visible()
    assert call.get_attribute("href") == "tel:112"
    expect(page.locator(".agent-label")).to_have_text("Press here to call")
    page.wait_for_timeout(700)
    tip, button = page.locator(".agent-pointer").bounding_box(), call.bounding_box()
    assert button["x"] <= tip["x"] <= button["x"] + button["width"] and button["y"] <= tip["y"] <= button["y"] + button["height"]
    assert model.requests == []
    page.locator("#sos-sheet").get_by_role("button", name="Close").click()
    expect(page.locator("#sos-sheet")).to_be_hidden()
    expect(page.locator(HAND)).to_have_count(0)


def test_somebody_who_feels_much_worse_gets_112_and_no_offer(visitor):
    demo_in(visitor.page)
    visitor.use_model(model := asks())
    visitor.say("I feel much worse than this morning and very weak. What should I do?")
    expect(visitor.page.locator("#sos-sheet")).to_be_visible()
    expect(visitor.replies().last).to_contain_text("Call 112 now")
    assert model.requests == []


@pytest.mark.parametrize("tool", [True, False])
def test_the_model_can_open_112_and_a_forgotten_action_does_not_matter(visitor, tool):
    page = visitor.page
    demo_in(page)
    steps = [("website_show_emergency_help", {})] if tool else []
    visitor.use_model(ScriptedModel(guide=[*steps, "Call 112 now. Do not wait for this service."]))
    visitor.say("My husband turned grey and cold and does not answer me")
    expect(page.locator("#sos-sheet")).to_be_visible()
    expect(page.locator("#sos-stopped")).to_be_hidden()
    expect(page.locator(".agent-label")).to_have_text("Press here to call")
    page.locator("#sos-sheet").get_by_role("button", name="Close").click()
    expect(page.locator(HAND)).to_have_count(0)
    expect(visitor.replies().last).to_contain_text("Call 112 now")


def test_on_a_phone_the_chat_makes_room_and_comes_back(visitor):
    page = visitor.page
    page.set_viewport_size({"width": 390, "height": 844})
    demo_in(page)
    visitor.use_model(asks(BOOK))
    visitor.say("Book the soonest skin doctor")
    dialog = page.locator("dialog.review[open]")
    dialog.get_by_role("button", name="Yes, book it").click()
    expect(page.locator("body.agent-driving")).to_have_count(1)
    expect(page.locator("#assistant")).to_be_hidden()
    expect(visitor.replies().last).to_contain_text("under My visits", timeout=20_000)  # Confirmed at once, or asked for: the time of day decides who is soonest.
    expect(page.locator("#assistant")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
