"""Browser tests: both sites on two addresses in real Chrome, with the real booking service
on a real PostgreSQL, and a scripted stand-in for the AI model.

    TEST_DATABASE_URL=postgresql://... python3 -m pytest e2e
"""

import base64
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import psycopg
import pytest
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).parents[1]
PORT = int(os.environ.get("E2E_PORT", 4203))  # Not near 4190, which browsers and Node refuse. Another port and database for each run lets runs go side by side.
CARE, CLINIC, SERVICE = f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT + 1}", f"http://localhost:{PORT + 2}"
PLAIN = f"http://127.0.0.1:{PORT + 3}"
CLINICS = f"{CARE}/?tab=clinics"  # The Clinics tab. Without "?tab" the page starts on Book.
DATABASE = os.environ.get("TEST_DATABASE_URL") or pytest.exit("Set TEST_DATABASE_URL to an empty test database first.", 2)


def wait_for(url, process):
    for _ in range(100):
        try:
            return urllib.request.urlopen(url, timeout=1)
        except OSError:
            assert process.poll() is None, f"{url} stopped"
            time.sleep(0.1)
    raise TimeoutError(url)


@pytest.fixture(scope="session", autouse=True)
def servers():
    for port in range(PORT, PORT + 11):
        with socket.socket() as probe:
            assert probe.connect_ex(("127.0.0.1", port)), f"Port {port} is in use"
    service = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "main:app", "--port", str(PORT + 2), "--log-level", "warning"], cwd=ROOT / "service",
        env=os.environ | {"DATABASE_URL": DATABASE, "SITE_ORIGINS": f"{CARE},{CLINIC}"})
    sites = subprocess.Popen(
        ["node", "scripts/serve.mjs"], cwd=ROOT, stdout=subprocess.DEVNULL,
        env=os.environ | {"CARE_PORT": str(PORT), "CLINIC_PORT": str(PORT + 1), "SCAN_PORT": str(PORT + 5), "BOOKING_API_URL": f"{SERVICE}/", "MODEL_KEY": "e2e-site-key",
                          "DATABASE_URL": DATABASE, "PATIENT_DATA_KEY": base64.b64encode(bytes(range(32))).decode()})
    plain = subprocess.Popen(  # As on a new deployment: no database and no AI key.
        ["node", "scripts/serve.mjs"], cwd=ROOT, stdout=subprocess.DEVNULL,
        env={k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "MODEL_KEY")} | {"CARE_PORT": str(PORT + 3), "CLINIC_PORT": str(PORT + 4), "SCAN_PORT": str(PORT + 8)})
    wait_for(f"{SERVICE}/health", service)
    wait_for(CARE, sites)
    wait_for(PLAIN, plain)
    yield
    service.terminate()
    sites.terminate()
    plain.terminate()


@pytest.fixture(scope="session")
def chrome():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME"), channel=None if os.environ.get("CHROME") else "chrome",
                                    args=["--enable-unsafe-swiftshader"])  # Draws the India map without a graphics card.
        yield browser
        browser.close()


@pytest.fixture
def db():
    with psycopg.connect(DATABASE, autocommit=True) as connection:
        connection.execute("TRUNCATE bookings")
        if connection.execute("SELECT to_regclass('attempts')").fetchone()[0]:
            connection.execute("TRUNCATE attempts, sign_ins, visit_requests")
        yield connection


@pytest.fixture
def context(chrome, db):
    context = chrome.new_context(viewport={"width": 1440, "height": 900})
    context.set_default_timeout(10_000)
    context.route("https://tiles.openfreemap.org/**", lambda route: route.abort())  # The pins must show without the tiles.
    yield context
    context.close()


def inside(page):
    """The page in the open pop-up: the clinic's own page."""
    return page.locator("dialog.clinic-frame[open] iframe").content_frame


def reach(page, button):
    """Waits until the pointer gets into a frame. In its first moments Chrome sends clicks to the page around it."""
    for _ in range(50):
        button.hover()
        if inside(page).locator("button:hover").count():
            return
        page.wait_for_timeout(100)
    raise AssertionError("The pointer never reached the frame")


DEMO = {"index": "patient-demo", "partner": "provider-demo", "hq": "hq-demo-2027"}


def sign_in(page, panel, user, password=None, site=CARE):
    """Opens a panel and signs in with its own form."""
    page.goto(f"{site}/{panel}.html")
    if panel == "index":
        page.click("#sign")
    form = page.locator("form", has=page.locator("[name=password]"))
    form.locator("[name=user]").fill(user)
    form.locator("[name=password]").fill(password or DEMO[panel])
    form.locator("[type=submit]").click()


def demo_in(page, panel="index", user="", query="", site=CARE):
    """Opens a panel and signs in with one press on a demo account."""
    page.goto(f"{site}/{panel}.html{query}")
    if panel == "index":
        page.click("#sign")
    action = "care.demoIn" if panel == "index" else "demoIn"
    page.locator(f"[data-do='{action}']" + (f"[data-value='{user}']" if user else "")).first.click()
    expect(page.locator("#sign")).to_have_text("Sign out")
    expect(page.locator(".toasts")).to_contain_text("Welcome")  # The pop-up is closed, and the focus is back.


def open_patient(page, name=None):
    """Signs in one of the ten demo patients on the page that is open."""
    page.click("#sign")
    page.locator("dialog[open] .demo li", has_text=name or "Asha Patil").get_by_role("button").click()
    expect(page.locator("#sign")).to_have_text("Sign out")
    expect(page.locator("dialog[open]")).to_have_count(0)


class Visitor:
    """One care-site tab, what it asked other sites, and its problems in the console."""

    def __init__(self, context):
        self.context, self.requests, self.problems = context, [], []
        context.on("request", lambda r: self.requests.append(r))
        self.page = context.new_page()
        self.page.on("console", lambda m: m.type == "error" and self.problems.append(m.text))
        self.page.on("pageerror", lambda e: self.problems.append(str(e)))

    def open(self, url=CLINICS):
        self.page.goto(url)
        expect(self.page.locator("body")).to_have_class(re.compile("can-ask"), timeout=20_000)
        return self

    def sign_in(self, name=None, url=CLINICS):
        """The black button and one press: the first demo patient, or the one with this name."""
        self.open(url)
        open_patient(self.page, name)
        return self

    def to(self, origin):
        return [r for r in self.requests if r.url.startswith(origin)]

    def use_model(self, model):
        """Every model request goes to the script instead of the site's server."""
        self.model = model
        self.context.route("**/api/chat/completions", model.answer)
        return self

    def say(self, text):
        expect(self.page.locator("body")).to_have_class(re.compile("can-ask"), timeout=20_000)
        if self.page.locator("#assistant-open").is_visible():
            self.page.click("#assistant-open")
        self.page.fill("#ns-input", text)
        self.page.keyboard.press("Enter")

    def replies(self):
        return self.page.locator("#ns-msgs .ns-msg.bot")


@pytest.fixture
def visitor(context):
    return Visitor(context)


class ScriptedModel:
    """Plays the model for every agent: each agent has a list of steps to take in order.

    A step is a tool call (name, arguments) or a text. A callable step gets the tool results
    that this agent has read so far. This tests our site and the runtime, not a real model.
    """

    def __init__(self, **agents):
        self.steps = {name: list(steps) for name, steps in agents.items()}
        self.requests = []

    AGENTS = {"You are the guide": "guide", "You find reachable": "finder", "You find the right type": "doctor", "You book clinic": "desk", "You are the slot desk": "clinic", "You explain how booking": "steps", "You are the rescue desk": "rescue", "You explain what the patients": "plan", "You are the scan desk": "centre"}

    def answer(self, route):
        request = route.request
        assert "authorization" not in request.headers, "the page must never hold a key"
        body = json.loads(request.post_data)
        self.requests.append(body)
        system = body["messages"][0]["content"]
        agent = next(name for start, name in self.AGENTS.items() if start in system)
        told = [m["content"].split("\n\nReply to the visitor in ")[0] for m in body["messages"] if m["role"] == "tool"]  # The page names the language after a result.
        results = [json.loads(text) if text[:1] in "{[" else text for text in told]
        step = self.steps[agent].pop(0)
        step = step(results) if callable(step) else step
        if isinstance(step, str):
            delta, reason = {"role": "assistant", "content": step}, "stop"
        else:
            offered = [tool["function"]["name"] for tool in body.get("tools", [])]
            assert step[0] in offered, f"{agent} is not offered {step[0]}, only {offered}"
            needed = next(tool["function"] for tool in body["tools"] if tool["function"]["name"] == step[0])["parameters"].get("required", [])
            given = {**({"only_this": True} if "only_this" in needed else {}), **step[1]}  # What a model says after a plain question.
            call = {"index": 0, "id": f"call_{len(self.requests)}", "type": "function", "function": {"name": step[0], "arguments": json.dumps(given)}}
            delta, reason = {"role": "assistant", "tool_calls": [call]}, "tool_calls"
        parts = [{"choices": [{"index": 0, "delta": delta, "finish_reason": None}]}, {"choices": [{"index": 0, "delta": {}, "finish_reason": reason}]}]
        stream = "".join(f"data: {json.dumps(part)}\n\n" for part in parts) + "data: [DONE]\n\n"
        route.fulfill(body=stream, headers={"Content-Type": "text/event-stream", "Access-Control-Allow-Origin": "*"})
