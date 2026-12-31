"""Something breaks at a hospital: the plan, the manager's yes and the patient's yes, in a real
browser, with the three scan centres on their own addresses."""

import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from playwright.sync_api import expect

from conftest import CARE, PLAIN, PORT, ScriptedModel, demo_in

SCANS = {name: PORT + 5 + i for i, name in enumerate(["pine", "kettle", "harbour"])}


def report(page, what="p03-ct", until="tomorrow"):
    page.locator(".head [data-do=somethingBroke]").click()
    page.locator("dialog[open] [name=id]").select_option(what)
    page.locator("dialog[open] [name=until]").select_option(until)
    page.locator("dialog[open] [type=submit]").click()
    expect(page.locator("[data-do=approvePlan]")).to_be_visible()


@pytest.mark.parametrize("site", [CARE, PLAIN], ids=["database", "browser"])
def test_a_broken_scanner_moves_a_patient_only_after_two_yeses(context, site):
    hospital, patient = context.new_page(), context.new_page()
    demo_in(hospital, "partner", "lantern-hill-hospital", site=site)
    report(hospital)
    rows = hospital.locator("tr[data-row^=s]")
    expect(rows).to_have_count(11)
    demo_in(patient, user="rohan-demo", site=site)
    expect(patient.locator(".broken")).to_have_count(0)  # Nobody hears about a plan before the manager's yes.

    hospital.bring_to_front()
    hospital.locator("[data-do=approvePlan]").click()
    row = hospital.locator("tr", has_text="Rohan Deshmukh")
    expect(row).to_contain_text("Asked")
    patient.reload()
    offer = patient.locator(".broken")
    expect(offer).to_contain_text("the CT scanner is out of use")
    expect(patient.locator(".toasts", has_text="Lantern Hill Hospital")).to_have_count(0)  # No reminder to drive there.
    offer.get_by_role("button", name="Yes, move my visit").click()
    expect(patient.locator("dialog[open]")).to_contain_text("successfully moved")
    expect(patient.locator("dialog[open]")).to_contain_text("Reference")
    assert len(context.pages) == 2, "nothing opens another tab"
    hospital.reload()
    hospital.locator("[data-do=tab][data-value=rescues]").click()
    expect(row).to_contain_text("Said yes, moved")


def test_a_centre_breaks_down_too_and_headquarters_sees_the_ledger(context):
    hospital, hq = context.new_page(), context.new_page()
    demo_in(hospital, "partner", "lantern-hill-hospital", site=PLAIN)
    report(hospital)
    hospital.locator("[data-do=approvePlan]").click()
    hospital.locator("[data-do=centreBreaks]").click()
    second = hospital.locator("section.pane", has=hospital.locator(".priority"))
    expect(second).to_contain_text("The scanner of")
    expect(hospital.locator("[data-do=centreBreaks]")).to_have_count(0)  # One at a time.
    expect(hospital.locator("main")).to_contain_text("In the second plan")
    second.locator("[data-do=approvePlan]").click()
    expect(hospital.locator("[data-do=approvePlan]")).to_have_count(0)
    second.get_by_role("button", name="Close this plan").click()
    expect(hospital.locator(".toasts, dialog[open]").first).to_contain_text("no new place yet")
    demo_in(hq, "hq", site=PLAIN)
    hq.locator("[data-do=tab][data-value=help]").click()
    expect(hq.locator("[data-table=help]")).to_contain_text("Copper Kettle Imaging")
    expect(hq.locator("main")).not_to_contain_text("Rohan")
    assert len(context.pages) == 2


def test_no_means_a_call_and_working_again_keeps_the_rest(context):
    hospital, patient = context.new_page(), context.new_page()
    demo_in(hospital, "partner", "lantern-hill-hospital", site=PLAIN)
    report(hospital)
    hospital.locator("[data-do=approvePlan]").click()
    expect(hospital.locator("[data-do=approvePlan]")).to_have_count(0)
    demo_in(patient, user="rohan-demo", site=PLAIN)
    patient.get_by_role("button", name="No, please call me").click()
    expect(patient.locator(".broken")).to_contain_text("will call you")
    hospital.reload()
    hospital.locator("[data-do=tab][data-value=rescues]").click()
    row = hospital.locator("tr", has_text="Rohan Deshmukh")
    expect(row).to_contain_text("The patient said no")
    row.locator("[data-do=settleCall]").click()
    expect(row).to_contain_text("Called")
    hospital.locator("[data-do=askWorksAgain]").click()
    hospital.locator("dialog[open] [data-do=worksAgain]").click()
    expect(hospital.locator("main")).to_contain_text("Nothing is broken")


@pytest.mark.parametrize("name", SCANS)
def test_each_centre_has_its_own_site_and_no_way_into_the_care_site(context, name):
    page = context.new_page()
    problems = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.goto(f"http://{name}.localhost:{SCANS[name]}/")
    expect(page.locator(".day li").first).to_be_visible()
    expect(page.locator("#rules div")).to_have_count(7)
    assert name in page.title().lower()
    assert not problems
    with pytest.raises(urllib.error.HTTPError):
        urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{SCANS[name]}/api/care/hq", data=b"{}"))


NEED = "Our CT scanner failed. We have to move 10 patients. What can you do for the group?"


def need_of(results):
    need = results[-1]["result"]
    return ("scan_times_pine", {"request": f"{NEED} From {need['from']} to {need['to']}."})


def offer_of(results):
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    return ("website_get_group_offer", {"patients": 10, "from": f"{now + timedelta(hours=1):%Y-%m-%d %H:%M}", "to": f"{now + timedelta(hours=48):%Y-%m-%d %H:%M}"})


def open_desk(page, model=None):
    """The hospital's plan is there, and the pop-up with the centres' agents is open."""
    if model:
        page.context.route("**/api/chat/completions", model.answer)
    demo_in(page, "partner", "lantern-hill-hospital")
    report(page)
    page.locator("[data-do=askAgents]").click()
    return page.locator("dialog.desk-frame[open] iframe").content_frame


def test_our_agent_gets_a_better_plan_from_the_centres_agents(context):
    page, problems, sent = context.new_page(), [], []
    page.on("pageerror", lambda error: problems.append(str(error)))
    context.on("request", lambda request: sent.append(request))
    model = ScriptedModel(rescue=[need_of, ("website_compare_offers", {})], centre=[offer_of] * 3)
    desk = open_desk(page, model)
    expect(desk.locator("#need")).to_contain_text("10 patients need another CT scanner")
    centres = [f"http://127.0.0.1:{port}" for port in SCANS.values()]
    asked = lambda: [r.url for r in sent if r.url.startswith(tuple(centres))]
    desk.locator("#ask").click(timeout=20_000)
    card = desk.locator(".ns-consent")
    expect(card).to_have_count(1)  # One question for all three.
    for name in ["Tall Pine Scans", "Copper Kettle Imaging", "Second Harbour Scan Centre", NEED]:
        expect(card).to_contain_text(name)
    assert not asked(), "no centre hears anything before the manager's yes"
    card.get_by_role("button", name="Yes, ask them").click()
    expect(desk.locator("#centres [data-state=offer]")).to_have_count(3, timeout=30_000)
    expect(desk.locator("#result")).to_contain_text("The offers make the plan better", timeout=20_000)
    expect(desk.locator("#ns-msgs .ns-msg.bot").last).to_contain_text("Nothing has changed yet")
    assert len(model.requests) == 5, "one call for the question, one for each centre, one to compare"
    everything = " ".join(str(m) for body in model.requests for m in body["messages"])
    names = page.locator("tr[data-row^=s] [data-do=openVisit]").evaluate_all("(all) => all.map((one) => one.textContent)")
    assert len(names) == 11 and not [name for name in names if name in everything], "no AI model hears a name"
    assert "group_offer_" not in everything, "the sealed offers go around every model"

    desk.locator("#use").click()
    expect(page.locator("dialog.desk-frame")).to_have_count(0)
    expect(page.locator("main")).to_contain_text("Group offers are in this plan")
    page.locator("[data-do=approvePlan]").click()
    expect(page.locator("tr", has_text="Rohan Deshmukh")).to_contain_text("Asked")
    assert len(context.pages) == 1 and not problems, problems


@pytest.mark.parametrize("site", [CARE, PLAIN], ids=["key", "no key"])
def test_the_guided_demo_needs_one_button_and_no_sign_in(context, site):
    page, problems = context.new_page(), []
    page.on("pageerror", lambda error: problems.append(str(error)))
    context.route("**/api/chat/completions", ScriptedModel(rescue=[need_of, ("website_compare_offers", {})], centre=[offer_of] * 3).answer)
    page.goto(site)
    page.get_by_role("link", name="60-second demo").click()
    page.get_by_role("button", name="Report the broken scanner").click()
    expect(page.locator("h1")).to_contain_text("of 11 patients have a new time")
    if site == CARE:
        page.get_by_role("button", name="Ask the centres' agents").click()
        desk = page.locator("dialog.desk-frame[open] iframe").content_frame
        desk.locator("#ask").click(timeout=20_000)
        desk.locator(".ns-consent").get_by_role("button", name="Yes, ask them").click()
        desk.locator("#use").click(timeout=40_000)
        expect(page.locator("main")).to_contain_text("Group offers are in this plan")
    else:
        page.get_by_role("button", name="Skip the agents").click()
    page.get_by_role("button", name="Approve, and ask").click()
    expect(page.locator("h1")).to_have_text("Rohan Deshmukh's phone")
    page.get_by_role("button", name="Yes, move my visit").click()
    expect(page.locator("h1")).to_have_text("Rohan Deshmukh's scan has moved")
    assert (page.get_by_text("AI agents got better offers").count() == 1) == (site == CARE), "the result never claims a step that was skipped"
    # The centre that took this patient fails too. The new plan never uses it, and asks for the same two yeses.
    failed = page.locator("[data-do=centreBreaks]").inner_text().removeprefix("What if ").removesuffix(" fails too?")
    page.locator("[data-do=centreBreaks]").click()
    expect(page.locator("h1")).to_have_text(f"Now the scanner of {failed} breaks too")
    expect(page.locator(".priority")).to_contain_text("helped before, so it gets help first now")
    expect(page.get_by_role("region", name="Patients")).not_to_contain_text(failed)
    if site == CARE:
        page.get_by_role("button", name="Ask the centres' agents").click()
        desk = page.locator("dialog.desk-frame[open] iframe").content_frame
        expect(desk.locator("#centres li")).to_have_count(2)
        expect(desk.locator("#centres")).not_to_contain_text(failed)
        page.locator("dialog.desk-frame").get_by_role("button", name="Close").click()
    page.get_by_role("button", name="Skip the agents").click()
    page.get_by_role("button", name="Approve, and ask").click()
    expect(page.locator(".handset")).to_contain_text(f"Now the scanner of {failed} is out of use too")
    page.get_by_role("button", name="Yes, move my visit").click()
    expect(page.get_by_text("Two scanners failed")).to_be_visible()
    expect(page.get_by_role("region", name="The help ledger")).to_contain_text("Lantern Hill Hospital")
    page.get_by_role("button", name="Start again").click()
    expect(page.locator("h1")).to_contain_text("scanner has just broken")
    page.get_by_role("link", name="Start page").click()
    expect(page.locator("#sign")).to_have_text("Sign in")
    demo_in(page, "partner", "lantern-hill-hospital", site=site)
    expect(page.locator(".head [data-do=somethingBroke]")).to_be_visible()  # The demo changed nothing in the visitor's own records.
    assert len(context.pages) == 1 and not problems, problems


def test_the_guided_demo_never_shows_a_step_that_the_server_did_not_take(context):
    page = context.new_page()
    page.goto(f"{PLAIN}/demo.html")
    page.route("**/api/care/tour", lambda route: route.abort())
    page.get_by_role("button", name="Report the broken scanner").click()
    expect(page.locator("[role=alert]")).to_contain_text("could not reach")
    expect(page.locator("h1")).to_contain_text("has just broken")
    page.unroute("**/api/care/tour")
    page.get_by_role("button", name="Report the broken scanner").click()
    expect(page.locator("h1")).to_contain_text("have a new time")


def test_after_no_no_centre_is_asked_and_the_first_plan_stays(context):
    page, sent = context.new_page(), []
    context.on("request", lambda request: sent.append(request.url))
    desk = open_desk(page, ScriptedModel(rescue=[need_of, "You did not want to ask them, so the plan stays as it is."]))
    desk.locator("#ask").click(timeout=20_000)
    desk.locator(".ns-consent").get_by_role("button", name="No, thanks").click()
    expect(desk.locator("#centres [data-state=no]")).to_have_count(3)
    expect(desk.locator("#ns-msgs .ns-msg.bot").last).to_contain_text("the plan stays as it is")
    assert not [url for url in sent if url.startswith(tuple(f"http://127.0.0.1:{port}" for port in SCANS.values()))]
    expect(desk.locator("#result")).to_be_hidden()
    page.locator("dialog.desk-frame").get_by_role("button", name="Close").click()
    expect(page.locator("[data-do=approvePlan]")).to_be_visible()


def test_a_manager_can_leave_out_a_centre_and_a_silent_one_is_named(context):
    page = context.new_page()
    context.route(f"http://127.0.0.1:{SCANS['harbour']}/**", lambda route: route.abort())
    model = ScriptedModel(rescue=[need_of, ("website_compare_offers", {})], centre=[offer_of])
    desk = open_desk(page, model)
    desk.locator("#ask").click(timeout=20_000)
    card = desk.locator(".ns-consent")
    card.locator("label", has_text="Copper Kettle").locator("input").uncheck()
    card.get_by_role("button", name="Yes, ask them").click()
    expect(desk.locator("#result")).to_be_visible(timeout=40_000)
    for key, state in {"pine": "offer", "kettle": "no", "harbour": "silent"}.items():
        expect(desk.locator(f"[data-centre={key}]")).to_have_attribute("data-state", state)


def test_without_an_ai_key_the_desk_says_so_and_the_plan_still_works(context):
    page = context.new_page()
    demo_in(page, "partner", "lantern-hill-hospital", site=PLAIN)
    report(page)
    page.locator("[data-do=askAgents]").click()
    desk = page.locator("dialog.desk-frame[open] iframe").content_frame
    expect(desk.locator("#assistant-status")).to_contain_text("not switched on")
    expect(desk.locator("#ask")).to_be_disabled()
    page.locator("dialog.desk-frame").get_by_role("button", name="Close").click()
    page.locator("[data-do=approvePlan]").click()
    expect(page.locator("tr", has_text="Rohan Deshmukh")).to_contain_text("Asked")


def test_the_rescue_desk_alone_shows_an_example_and_only_this_site_may_frame_it(context):
    page = context.new_page()
    answer = page.goto(f"{CARE}/rescue/")
    expect(page.locator("#need")).to_contain_text("Example: 8 patients")
    assert "frame-ancestors 'self'" in answer.headers["content-security-policy"]
