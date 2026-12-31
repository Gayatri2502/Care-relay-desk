"""The hospital's website is dark: its manager goes on from a partner's site, with the care site blocked."""

import re

import pytest
from conftest import CARE, PLAIN, PORT
from playwright.sync_api import expect

HARBOUR = f"http://127.0.0.1:{PORT + 7}"


def stored(page, site=CARE):
    page.goto(f"{site}/lights-out.html")
    page.get_by_role("button", name="Lock the copy and store it").click()
    expect(page.locator("h1")).to_contain_text("Print this code")
    return page.locator(".recovery").inner_text()


def test_the_rescue_works_from_a_partners_site_while_ours_is_unreachable(context):
    page = context.new_page()
    problems = []
    page.on("pageerror", lambda e: problems.append(str(e)))
    sent = []
    page.on("request", lambda r: sent.append((r.url, r.post_data or "")))
    code = stored(page)
    assert not any(code in body or code.replace("-", "") in body for _, body in sent), "the code never leaves the page"
    phone = "+91 00000"
    assert not any(phone in body for _, body in sent)

    page.get_by_role("button", name="Now switch everything off").click()
    context.route(f"{CARE}/**", lambda route: route.abort())  # From here on, our own site is really gone for this browser.
    sent.clear()
    page.get_by_role("link", name="Go to Second Harbour").click()
    expect(page.locator("#code")).to_have_value(code)
    assert page.url == f"{HARBOUR}/lights-out.html", "the code is out of the address"
    page.get_by_role("button", name="Open the copy").click()
    expect(page.locator("h1")).to_contain_text("Your list is open")
    page.get_by_role("button", name="Find new places").click()
    expect(page.locator("h1")).to_contain_text(re.compile(r"\d+ of \d+ patients can get a new time"))
    page.get_by_role("button", name="Approve, and keep").click()
    expect(page.locator("h1")).to_contain_text("Now call your patients")
    page.get_by_role("button", name="Said yes").first.click()
    expect(page.locator(".calls")).to_contain_text(re.compile(r"Reference (PINE|KETTLE|HARBOUR)-"))
    page.get_by_role("button", name="Said no").first.click()
    expect(page.locator(".calls")).to_contain_text("Said no. The centre has its time back.")
    page.get_by_role("button", name="Delete the locked copy here").click()
    expect(page.locator(".notice")).to_contain_text("The locked copy is deleted")
    assert all(url.startswith(HARBOUR) for url, _ in sent), [url for url, _ in sent if not url.startswith(HARBOUR)]
    assert not any(phone in body or code in body or "LH-" in body for _, body in sent), "the partner's server learns nothing about a patient"
    assert not problems


def test_a_wrong_code_opens_nothing_and_says_why(context):
    page = context.new_page()
    page.goto(f"{HARBOUR}/lights-out.html")
    page.fill("#code", "ABCD")
    page.keyboard.press("Enter")
    expect(page.get_by_role("alert")).to_contain_text("20 letters and numbers")
    page.fill("#code", "ABCD-EFGH-JKMN-PQRS-TUVW")
    page.keyboard.press("Enter")
    expect(page.get_by_role("alert")).to_contain_text("No copy opens with this code")
    expect(page.locator("#code")).to_have_value("ABCD-EFGH-JKMN-PQRS-TUVW")


@pytest.mark.parametrize("width", [320])
def test_the_pages_fit_a_phone(context, width):
    page = context.new_page()
    page.set_viewport_size({"width": width, "height": 700})
    fits = "document.documentElement.scrollWidth <= innerWidth"
    stored(page, PLAIN)
    assert page.evaluate(fits)
    page.get_by_role("button", name="Now switch everything off").click()
    page.get_by_role("link", name="Go to Second Harbour").click()
    page.get_by_role("button", name="Open the copy").click()
    page.get_by_role("button", name="Find new places").click()
    page.get_by_role("button", name="Approve, and keep").click()
    expect(page.locator("h1")).to_contain_text("Now call your patients")
    assert page.evaluate(fits)


def test_only_a_centre_that_keeps_copies_says_so(context):
    page = context.new_page()
    page.goto(HARBOUR)
    expect(page.locator("#copies")).to_be_visible()
    page.goto(f"http://127.0.0.1:{PORT + 5}")
    expect(page.locator("#rules")).to_contain_text("Fee")
    expect(page.locator("#copies")).to_be_hidden()
