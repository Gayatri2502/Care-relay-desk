"""Section 6 of the agentic web spec (MVP Profile 0.3): the interoperability checks, in a real browser with
both sites on two addresses. Cycles, budgets and private data are in tests/agent-network.test.mjs."""

import json

import pytest
from playwright.sync_api import expect

from conftest import CARE, CLINIC, CLINICS, ScriptedModel
from test_assistant import ASK_FINDER, SLOTS, finding, last

KEY = "visitor-own-key-0123456789"
ELSEWHERE = "http://localhost:4999"


def allow(visitor):
    visitor.page.locator(".ns-consent").get_by_role("button", name="Yes, ask them").click()


def test_the_published_network_runs_here_with_the_sites_own_model_and_no_key(visitor):
    visitor.sign_in().use_model(model := finding())
    visitor.say("Which clinic can see me before the deadline?")
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("Clinic B can see you at 10:35")
    asked = [r.url for r in visitor.requests if r.url.endswith("/chat/completions")]
    assert set(asked) == {f"{CARE}/api/chat/completions"}, "every agent, the partner's too, thinks through this site's router"
    systems = [r["messages"][0]["content"] for r in model.requests]
    assert any("You are the slot desk" in text for text in systems), "the partner's agent ran in this browser"
    assert any("You find reachable" in text for text in systems), "an internal agent was called"


def test_the_partners_files_are_read_only_after_yes_and_exactly_the_named_network(visitor):
    visitor.sign_in().use_model(finding())
    visitor.say("Which clinic can see me before the deadline?")
    card = visitor.page.locator(".ns-consent")
    expect(card).to_contain_text(CLINIC.removeprefix("http://"))
    card.locator("summary").click()
    expect(card).to_contain_text("Which urgent_exam slots are open, and what does each clinic charge?")  # The nature of the request, word for word.
    assert visitor.to(CLINIC) == []
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("Clinic B can see you at 10:35")
    read = [r.url for r in visitor.to(CLINIC)]
    assert f"{CLINIC}/agent-manifest.json" in read and f"{CLINIC}/clinic_slots.network.json" in read
    for request in visitor.to(CLINIC):
        assert not {"authorization", "cookie"} & set(request.headers), request.url


def test_another_network_is_never_run_in_place_of_the_named_one(visitor):
    def renamed(route):
        manifest = route.fetch().json()
        manifest["networks"][0]["name"] = "other"
        route.fulfill(json=manifest, headers={"Access-Control-Allow-Origin": "*"})

    visitor.context.route(f"{CLINIC}/agent-manifest.json", renamed)
    visitor.sign_in().use_model(finding(guide=[ASK_FINDER, last], finder=[SLOTS, last], clinic=[]))
    visitor.say("Which clinic can see me?")
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("No published network named")


def test_a_visitors_own_key_goes_to_the_chosen_router_only(visitor):
    """BYOK is for developers (?inspect=1). Patients never see it."""
    page = visitor.page
    page.goto(CARE)
    page.evaluate("""([key]) => localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "mine", updatedAt: "2027-01-01T00:00:00Z",
        profiles: [{ id: "mine", name: "Mine", key, router: "https://api.otari.ai/api/v1", model: "test/model", updatedAt: "2027-01-01T00:00:00Z" }] }))""", [KEY])
    model = finding()
    seen = []

    def router(route):
        seen.append(route.request.headers.get("authorization", ""))
        headers = {k: v for k, v in route.request.headers.items() if k != "authorization"}
        assert headers
        if route.request.method == "OPTIONS":
            return route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"})
        if not route.request.url.endswith("/chat/completions"):
            return route.fulfill(json={"data": []}, headers={"Access-Control-Allow-Origin": "*"})
        original = route.request
        class Quiet:  # The script refuses a request with a key, because our own server must never get one.
            request = type("R", (), {"headers": headers, "post_data": original.post_data})()
            fulfill = staticmethod(route.fulfill)
        return model.answer(Quiet)

    visitor.context.route("https://api.otari.ai/**", router)
    visitor.sign_in(url=f"{CLINICS}&inspect=1")
    visitor.say("Which clinic can see me before the deadline?")
    if page.locator(".ns-consent").count() == 0:
        page.locator(".ns-consent").wait_for(timeout=20_000)
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("Clinic B can see you at 10:35", timeout=20_000)
    assert any(KEY in one for one in seen), "the chosen router gets it"
    for request in visitor.requests:
        if not request.url.startswith("https://api.otari.ai"):
            assert KEY not in request.url + json.dumps(request.headers) + (request.post_data or ""), request.url
    assert visitor.to(CLINIC), "the partner was contacted"


def test_a_redirect_from_the_partner_to_another_address_is_not_followed(visitor):
    visitor.context.route(f"{CLINIC}/agent-manifest.json", lambda route: route.fulfill(status=302, headers={"Location": f"{ELSEWHERE}/agent-manifest.json", "Access-Control-Allow-Origin": "*"}))
    visitor.sign_in().use_model(finding(guide=[ASK_FINDER, last], finder=[SLOTS, last], clinic=[]))
    visitor.say("Which clinic can see me?")
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("Error from")
    assert visitor.to(ELSEWHERE) == []


@pytest.mark.parametrize("change", [
    lambda network: network["tools"].append(dict(network["tools"][1])),
    lambda network: network["tools"][0]["tools"].append("nobody"),
    lambda network: network.update(tools=[]),
], ids=["two agents with one name", "a missing agent", "no agents"])
def test_a_wrong_network_never_starts_and_the_page_says_so(visitor, change):
    def edited(route):
        network = route.fetch().json()
        change(network)
        route.fulfill(json=network)

    page = visitor.page
    page.route("**/care20.network.json", edited)
    page.goto(f"{CLINICS}&inspect=1")
    expect(page.locator("#assistant-status")).to_contain_text("The assistant did not load", timeout=20_000)
    assert not any("chat/completions" in r.url for r in visitor.requests)
    assert page.locator("text=Continue as a demo patient").is_visible(), "the page itself still works"


def test_a_wrong_network_of_the_partner_never_runs(visitor):
    def edited(route):
        network = route.fetch().json()
        network["tools"].append(dict(network["tools"][0]))
        route.fulfill(json=network, headers={"Access-Control-Allow-Origin": "*"})

    visitor.context.route(f"{CLINIC}/clinic_slots.network.json", edited)
    visitor.sign_in().use_model(model := finding(guide=[ASK_FINDER, last], finder=[SLOTS, last], clinic=[]))
    visitor.say("Which clinic can see me?")
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("cannot run")
    assert not any("You are the slot desk" in r["messages"][0]["content"] for r in model.requests)


def test_developers_can_follow_every_step(visitor):
    """5, "Observable execution": the router, the contacted site, the calls and the visitor's answer."""
    visitor.sign_in(url=f"{CLINICS}&inspect=1").use_model(finding())
    visitor.say("Which clinic can see me before the deadline?")
    allow(visitor)
    expect(visitor.replies().last).to_contain_text("Clinic B can see you at 10:35")
    page = visitor.page
    expect(page.locator("#agent-app")).to_contain_text("You confirm every action that changes something before it runs")
    page.evaluate("document.querySelectorAll('#assistant details').forEach((item) => { item.open = true; })")
    text = page.locator("#assistant").inner_text()
    clinics = CLINIC.removeprefix("http://")
    for step in ("Model router: /api, paid for by this site", "access_finder", f"Visitor's answer: allow for {clinics}", f"Reads another site's network: ", "slot_desk", f"Receipt: list_open_slots on {clinics}, read, succeeded"):
        assert step in text, f"{step} is not in {text[-2500:]}"


def test_private_context_stays_here(visitor):
    """No field is named in an allow rule, so none reaches a model, the partner or its agents."""
    visitor.sign_in().use_model(model := finding())
    page = visitor.page
    page.click("#assistant-open")
    page.evaluate("""() => { window.turn = __nsweb.engine.runTurn("Which clinic can see me before the deadline?", { slyData: { home_address: "SECRET-LANE-9" } }); }""")
    allow(visitor)
    assert "Clinic B can see you at 10:35" in page.evaluate("window.turn.then((result) => JSON.stringify(result))")
    calls = page.evaluate("""() => __nsweb.trace.events.filter((item) => item.kind === "remote_call" && item.phase === "start").map((item) => item.requestPayload.sly_data)""")
    assert calls == [{}], "the partner gets no private field, not even its name"
    assert "SECRET-LANE" not in json.dumps(model.requests)
    assert not any("SECRET-LANE" in r.url + (r.post_data or "") for r in visitor.requests)


def test_the_clinics_site_is_a_network_of_two_agents_too(context):
    from conftest import Visitor

    desk = Visitor(context).open(CLINIC)
    desk.use_model(ScriptedModel(clinic=[("booking_guide", {"request": "How long is a time kept?"}), last], steps=[("website_get_booking_steps", {}), lambda r: f"It is kept for {r[0]['result']['hold_seconds']} seconds."]))
    desk.say("How long do you keep a time for me?")
    expect(desk.replies().last).to_contain_text("It is kept for 90 seconds.")
    assert desk.problems == []
