"""Something breaks at a hospital: the plan, the manager's yes and the patient's yes, in a real
browser, with the three scan centres on their own addresses."""

import urllib.request

import pytest
from playwright.sync_api import expect

from conftest import CARE, PLAIN, PORT, demo_in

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
