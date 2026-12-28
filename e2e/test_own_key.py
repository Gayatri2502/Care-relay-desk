"""A visitor's own AI key, saved in the browser under ?inspect=1: what happens at its limit, and how to stop using it.

The provider is a stand-in, and so is the site's server. No key here is real.
"""

import json
import re

from playwright.sync_api import expect

from conftest import CARE, ScriptedModel

KEY = "gsk_not_a_real_key"
LIMIT = {"error": {"message": "Rate limit reached for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000", "code": "rate_limit_exceeded"}}


class Provider:
    """Plays api.groq.com. With no answers left it is at its limit."""

    def __init__(self, visitor, *answers):
        self.asked, self.answers = [], ScriptedModel(guide=list(answers)) if answers else None
        visitor.context.route("https://api.groq.com/**", self.route)

    def route(self, route):
        request, headers = route.request, {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
        if request.method == "OPTIONS":
            return route.fulfill(status=204, headers=headers)
        if request.url.endswith("/models"):
            return route.fulfill(json={"data": [{"id": "openai/gpt-oss-120b"}]}, headers=headers)
        if request.method != "POST":
            return route.fulfill(status=404, headers=headers)
        self.asked.append(json.loads(request.post_data))
        assert request.headers["authorization"] == f"Bearer {KEY}"
        return route.fulfill(status=429, json=LIMIT, headers=headers)


def save_key(visitor):
    page = visitor.page
    visitor.open(f"{CARE}/?inspect=1")
    page.locator(".ns-settings > summary").first.click()
    page.fill("#ns-key", KEY)
    with page.expect_navigation():
        page.click("#ns-apply")
    expect(page.locator("body")).to_have_class(re.compile("can-ask"), timeout=20_000)


def test_at_the_limit_of_their_own_key_the_site_answers_and_never_sees_the_key(visitor):
    provider = Provider(visitor)
    visitor.use_model(model := ScriptedModel(guide=["Hello from the site.", "Hello again."]))
    save_key(visitor)
    visitor.say("What can you do for me?")
    expect(visitor.replies().last).to_contain_text("Hello from the site.")
    expect(visitor.page.locator("#assistant-status")).to_contain_text("Your own AI key at api.groq.com has reached its limit")
    visitor.say("And what else can you do?")
    expect(visitor.replies().last).to_contain_text("Hello again.")
    assert len(provider.asked) == 1, "it rests, and is not asked for each message"
    assert KEY not in json.dumps(model.requests)


def test_a_deleted_key_is_not_used_any_more(visitor):
    provider = Provider(visitor)
    visitor.use_model(ScriptedModel(guide=["Hello from the site."]))
    save_key(visitor)
    page = visitor.page
    page.locator(".ns-settings > summary").first.click()
    page.locator(".ns-settings-advanced > summary").click()
    page.click("#ns-delete-profile")
    page.wait_for_timeout(1500)
    visitor.say("What can you do for me?")
    expect(visitor.replies().last).to_contain_text("Hello from the site.")
    assert provider.asked == []


def test_one_press_goes_back_to_the_sites_own_ai(visitor):
    provider = Provider(visitor)
    visitor.use_model(ScriptedModel(guide=["Hello from the site."]))
    save_key(visitor)
    page = visitor.page
    page.locator(".ns-settings > summary").first.click()
    with page.expect_navigation():
        page.get_by_role("button", name="Use this website's own AI").click()
    visitor.say("What can you do for me?")
    expect(visitor.replies().last).to_contain_text("Hello from the site.")
    assert provider.asked == []
