import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from jsonschema import Draft202012Validator, FormatChecker

CODE, SLOT = "K7P2QX", "B-1035"
ROOT = Path(__file__).parents[2]


def hold(api, code=CODE, slot=SLOT, key=None):
    return api.post("/holds", json={"code": code, "slot_id": slot, "request_key": key or str(uuid4())})


def confirm(api, key):
    return api.post("/bookings", json={"request_key": key})


def test_two_requests_at_the_same_moment_give_one_booking_and_one_clear_refusal(api, db):
    for _ in range(10):
        db.execute("TRUNCATE bookings")
        start = Barrier(8)

        def race(key):
            start.wait()
            answer = hold(api, key=key)
            return answer.status_code, answer.json().get("reason"), confirm(api, key).status_code

        with ThreadPoolExecutor(8) as people:
            results = sorted(people.map(race, [str(uuid4()) for _ in range(8)]))
        assert results == [(200, None, 200)] + [(409, "taken", 404)] * 7
        assert db.execute("SELECT count(*) FROM bookings").fetchone() == (1,)


def test_a_hold_lasts_90_seconds_and_then_frees_the_slot(api, db):
    key = str(uuid4())
    assert 88 <= hold(api, key=key).json()["seconds_left"] <= 90
    assert api.get("/slots", params={"code": CODE}).json() == {"taken": [SLOT]}
    db.execute("UPDATE bookings SET expires_at = now() - interval '1 second'")
    assert confirm(api, key).json() == {"reason": "expired"}
    assert api.get("/slots", params={"code": CODE}).json() == {"taken": []}
    assert hold(api).status_code == 200


def test_a_repeated_confirmation_books_once(api, db):
    key = str(uuid4())
    hold(api, key=key)
    with ThreadPoolExecutor(6) as people:
        answers = [a.json() for a in people.map(lambda _: confirm(api, key), range(6))]
    assert len({a["reference"] for a in answers}) == 1
    assert answers[0]["reference"].startswith("DEMO-B1035-K7P-")
    assert api.post(f"/holds/{key}/cancel").json() == {"reason": "not_held"}
    assert db.execute("SELECT count(*) FROM bookings WHERE status = 'confirmed'").fetchone() == (1,)


def test_a_repeated_hold_is_the_same_hold_and_a_reused_key_is_refused(api):
    key = str(uuid4())
    assert hold(api, key=key).status_code == hold(api, key=key).status_code == 200
    assert hold(api, slot="C-1050", key=key).json() == {"reason": "key_reused"}


def test_a_lost_reply_can_be_looked_up(api):
    key = str(uuid4())
    hold(api, key=key)
    assert api.get("/bookings", params={"code": CODE, "slot_id": SLOT}).status_code == 404
    reference = confirm(api, key).json()["reference"]  # Say this answer never arrived.
    assert api.get("/bookings", params={"code": CODE, "slot_id": SLOT}).json()["reference"] == reference


def test_another_visitor_sees_and_blocks_nothing(api):
    key = str(uuid4())
    hold(api, key=key)
    reference = confirm(api, key).json()["reference"]
    other = "AAAAAA"
    assert api.get("/bookings", params={"code": other, "reference": reference}).json() == {"reason": "not_found"}
    assert api.get("/slots", params={"code": other}).json() == {"taken": []}
    assert hold(api, code=other).status_code == 200


def test_wrong_input_is_refused_and_stores_nothing(api, db):
    assert hold(api, slot="Z-9999").json() == {"reason": "unknown_slot"}
    assert confirm(api, str(uuid4())).json() == {"reason": "unknown_hold"}
    body = {"code": CODE, "slot_id": SLOT, "request_key": str(uuid4())}
    for wrong in ({"code": "asha"}, {"slot_id": "'; DROP TABLE bookings;--"}, {"request_key": "1"}, {"name": "Asha"}):
        assert api.post("/holds", json=body | wrong).status_code == 422
    assert db.execute("SELECT count(*) FROM bookings").fetchone() == (0,)


def test_only_the_two_sites_may_call_from_a_browser(api):
    ok = api.get("/slots", params={"code": CODE}, headers={"Origin": "http://localhost:4174"})
    assert ok.headers["access-control-allow-origin"] == "http://localhost:4174"
    other = api.get("/slots", params={"code": CODE}, headers={"Origin": "https://other.example"})
    assert "access-control-allow-origin" not in other.headers


def test_a_standard_json_schema_library_agrees_with_our_checker():
    check = Draft202012Validator(json.loads((ROOT / "web/shared/availability.schema.json").read_text()), format_checker=FormatChecker())
    read = lambda path: json.loads((ROOT / path).read_text())
    assert check.is_valid(read("web/clinic/data/availability.json"))
    assert check.is_valid(read("web/shared/examples/availability.valid.json"))
    assert not check.is_valid(read("web/shared/examples/availability.invalid.json"))
