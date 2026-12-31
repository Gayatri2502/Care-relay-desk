"""Can everybody use it? Accessibility rules, other browsers, and 112 when things fail."""

import io
import re

import pytest
from axe_playwright_python.sync_playwright import Axe
from PIL import Image
from playwright.sync_api import expect, sync_playwright

from conftest import CARE, CLINIC, CLINICS, Visitor, open_patient


def booking(page, until):
    """Walks a demo patient through a booking up to one screen."""
    steps = {
        "book": lambda: page.click("#tab-book") or page.wait_for_selector("[data-provider]"),
        "times": lambda: page.locator("[data-do='care.chooseProvider']").first.click(),
        "sign in to book": lambda: page.locator("dialog [data-do='care.confirmBooking']").click(),
        "booked": lambda: page.locator("[data-do='care.demoIn']").first.click() or page.locator("dialog [data-do='care.confirmBooking']").click() or page.wait_for_selector("dialog >> text=/successfully|has been sent/"),
        "my visits": lambda: page.click("dialog >> text=Done"),
        "cancel": lambda: page.locator("[data-do='care.askCancel']").first.click(),
    }
    for name, step in steps.items():
        step()
        if name == until:
            return

def hospital(page, until):
    """Walks through the Hospitals tab up to one screen."""
    steps = {
        "id": lambda: page.click("#tab-hospitals") or page.wait_for_selector(".demo-ids"),
        "code": lambda: page.fill("#patient-id", "00-2026-0107-9199") or page.keyboard.press("Enter") or page.wait_for_selector(".demo-code"),
        "pin": lambda: page.click("text=Use this code"),
        "list": lambda: page.click("text=Show hospitals") or page.wait_for_selector("[data-hospital]"),
        "ask": lambda: page.locator("[data-hospital] .button").first.click(),
        "visits": lambda: page.click("text=Send request") or page.wait_for_selector("[data-visit]"),
    }
    for name, step in steps.items():
        step()
        if name == until:
            return


STATES = {
    "clinics sign in": lambda page: page.wait_for_selector(".demo-ids"),
    "home": lambda page: open_patient(page),
    "answer": lambda page: (open_patient(page), page.click("text=Find my clinic"), expect(page.locator("#view h1")).to_contain_text("Clinic B")),
    "no clinic": lambda page: (open_patient(page, "Ananya Das"), page.click("text=Find my clinic"), expect(page.locator("#view h1")).to_contain_text("No clinic")),
    "not asked": lambda page: open_patient(page) or page.click("text=Show clinics without asking"),
    "sign in": lambda page: hospital(page, "id"),
    "wrong id": lambda page: (hospital(page, "id"), page.fill("#patient-id", "123"), page.click("#view button:text-is('Continue')"), page.wait_for_selector("#patient-id-problem")),
    "code": lambda page: hospital(page, "code"),
    "pin code": lambda page: (hospital(page, "pin"), page.click("text=Your details")),
    "hospitals": lambda page: hospital(page, "list"),
    "doctor type": lambda page: (hospital(page, "list"), page.select_option("#department", "eyes"), page.wait_for_selector("text=matches: eye doctor")),
    "ask": lambda page: hospital(page, "ask"),
    "visits": lambda page: hospital(page, "visits"),
    "book": lambda page: booking(page, "book"),
    "times": lambda page: booking(page, "times"),
    "sign in to book": lambda page: booking(page, "sign in to book"),
    "booked": lambda page: booking(page, "booked"),
    "my visits": lambda page: booking(page, "my visits"),
    "cancel": lambda page: booking(page, "cancel"),
    "register": lambda page: (booking(page, "sign in to book"), page.click("dialog >> text=Register"), page.click("dialog button[type=submit]"), page.wait_for_selector("dialog .form-problem")),
    "place": lambda page: (page.click("#tab-book"), page.click("[data-do='care.choosePlace']"), page.wait_for_selector("dialog[open]")),
    "switch patient": lambda page: (open_patient(page), page.click("#view [data-do='care.account']"), page.wait_for_selector("dialog .demo")),
    "far away": lambda page: (open_patient(page), page.click("#view [data-do='care.choosePlace']"), page.fill("dialog [name=pin]", "560001"), page.click("text=Use this PIN code"), page.wait_for_selector("text=See hospitals there")),
    "112": lambda page: page.click("text=Get help"),
    "assistant": lambda page: page.click("#assistant-open"),
}


def problems(page):
    result = Axe().run(page, options={"runOnly": ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]}).response
    found = result["violations"]
    return [f"{v['id']}: {n['target']} {n['failureSummary'].splitlines()[1:2]}" for v in found for n in v["nodes"]]


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 390])
@pytest.mark.parametrize("state", STATES)
def test_no_accessibility_rule_is_broken(chrome, db, scheme, width, state):
    # More contrast gives solid panels. The checker cannot judge text on glass, so the next
    # test measures that from the pixels.
    context = chrome.new_context(viewport={"width": width, "height": 860}, color_scheme=scheme, bypass_csp=True, reduced_motion="reduce", contrast="more")
    page = Visitor(context).open().page
    STATES[state](page)
    page.wait_for_timeout(300)
    assert problems(page) == []
    context.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("path", ["/", "/book.html?slot=B-1035&code=AAAAAA", "/find.html?ref=X&code=AAAAAA"])
def test_no_accessibility_rule_is_broken_on_the_clinics_site(chrome, db, scheme, path):
    context = chrome.new_context(color_scheme=scheme, bypass_csp=True, reduced_motion="reduce", contrast="more")
    page = context.new_page()
    page.goto(CLINIC + path)
    page.wait_for_timeout(1200)
    assert problems(page) == []
    context.close()


def luminance(rgb):
    parts = [(c / 255) / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 390])
@pytest.mark.parametrize("state", ["home", "book", "my visits", "answer", "sign in", "pin code", "hospitals", "ask", "visits", "assistant"])
def test_text_on_glass_is_readable_over_the_map(chrome, db, scheme, width, state):
    """Hides the text, then compares its colour with the worst pixel behind it."""
    context = chrome.new_context(viewport={"width": width, "height": 860}, color_scheme=scheme, reduced_motion="reduce")
    page = Visitor(context).open().page
    STATES[state](page)
    page.wait_for_timeout(900)
    # Each visible line of text, inside the pane that it sits on.
    found = page.evaluate("""() => [...document.querySelectorAll('#panel, #assistant, .bar, .sos')].flatMap((glass) => {
      const pane = glass.getBoundingClientRect(), walk = document.createTreeWalker(glass, NodeFilter.SHOW_TEXT), lines = [];
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const el = node.parentElement, style = getComputedStyle(el), range = document.createRange();
        if (!node.textContent.trim() || el.closest('button, .sr') || !el.checkVisibility()) continue;
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          const inside = box.width > 4 && box.top > pane.top + 4 && box.bottom < Math.min(pane.bottom, innerHeight) - 4 && box.top >= 0;
          // The round help button floats over the page while it scrolls. It is not the glass behind the text.
          const ask = document.querySelector('#assistant-open').getBoundingClientRect();
          const under = box.right > ask.left && box.left < ask.right && box.bottom > ask.top && box.top < ask.bottom;
          const seen = inside && !under && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          if (seen) lines.push({ text: node.textContent.trim().slice(0, 40), color: style.color, box: [box.x, box.y, box.width, box.height], big: parseFloat(style.fontSize) >= 24 });
        }
      }
      return lines;
    })""")
    assert len(found) >= 4
    page.add_style_tag(content="* { color: transparent !important; caret-color: transparent !important }")
    page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 150))))")  # The hidden text is off the screen now.
    shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    worst = []
    for item in found:
        x, y, w, h = item["box"]
        text = luminance([float(n) for n in re.findall(r"[\d.]+", item["color"])[:3]])
        behind = [luminance(p) for _, p in shot.crop((int(x), int(y), int(x + w), int(y + h))).getcolors(1 << 24)]
        contrast = min((max(text, b) + 0.05) / (min(text, b) + 0.05) for b in (min(behind), max(behind)))
        worst.append((round(contrast, 2), item["text"], 3 if item["big"] else 4.5))
    assert [w for w in worst if w[0] < w[2]] == []
    context.close()


@pytest.mark.parametrize("name", ["firefox", "webkit"])
def test_the_whole_journey_works_in_firefox_and_in_safaris_engine(name, db):
    import os
    import subprocess
    import sys

    # Playwright's sync API runs once in a process, and the other tests already use it.
    code = f'''
import re
from playwright.sync_api import expect, sync_playwright
with sync_playwright() as p:
    browser = p.{name}.launch()
    page = browser.new_page(viewport={{"width": 1280, "height": 860}})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto("{CLINICS}")
    expect(page.locator("body")).to_have_class(re.compile("can-ask"), timeout=20000)
    page.click("text=Continue as a demo patient")
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("Clinic B can see you at 10:35")
    page.click("text=Book 10:35 at Clinic B")
    window = page.locator("dialog.clinic-frame iframe").content_frame
    window.locator("#name").fill("Test Visitor")
    window.locator("text=Confirm booking").click()
    reference = window.locator(".reference").text_content()
    window.locator("text=Go back").click()
    expect(page.locator("#view")).to_contain_text(reference)
    assert page.locator("#map .route").first.get_attribute("d").startswith("M")
    page.click("#sign")
    page.click("#tab-hospitals")
    page.fill("#patient-id", "00-2026-0863-3527")
    page.keyboard.press("Enter")
    page.click("text=Use this code")
    page.click("text=Show hospitals")
    expect(page.locator("#view h1")).to_have_text("Hospitals near 143001")
    page.locator("[data-hospital] .button").first.click()
    page.click("text=Send request")
    expect(page.locator("#view h1")).to_have_text("Your request is waiting")
    page.click("text=Get help")
    expect(page.locator("#sos-title")).to_be_visible()
    assert errors == [], errors
    browser.close()
'''
    run = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=os.environ)
    assert run.returncode == 0, run.stderr[-1500:]


def test_112_works_with_no_script_and_when_the_connection_is_lost(chrome, visitor):
    context = chrome.new_context(java_script_enabled=False)
    page = context.new_page()
    page.goto(CARE)
    expect(page.locator(".sos")).to_contain_text("Call 112 now")
    page.click("text=Get help")
    for line in ("Call 112 now", "आत्ताच 112", "अभी 112"):
        expect(page.locator("#sos-sheet")).to_contain_text(line)
    expect(page.locator("#sos-title")).to_be_visible()
    context.close()

    page = visitor.sign_in().page
    page.wait_for_timeout(500)
    visitor.context.set_offline(True)
    page.click("text=Find my clinic")
    expect(page.locator("#view h1")).to_have_text("The clinics aren't answering", timeout=20_000)
    page.click("text=Get help")
    expect(page.locator("#sos-title")).to_be_visible()


def test_the_map_keeps_its_colours_with_less_motion(chrome):
    """With "reduce motion" every colour was once read as the first one, so the map was blank."""
    context = chrome.new_context(reduced_motion="reduce")
    page = context.new_page()
    page.goto(CARE)
    colours = page.evaluate("async () => (await import('/js/india-map.js')).readColours()")
    context.close()
    assert len(set(colours.values())) > 6, colours
