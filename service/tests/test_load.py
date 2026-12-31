"""Plan section 15, service quality: arrivals at the planned peak, and at twice that rate.

The plan's peak is 30 visitors an hour for two hours. Every visitor here arrives at once,
which is much harder than spreading them out."""

import os
import socket
import statistics
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import httpx
import pytest


@pytest.fixture(scope="module")
def server():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    process = subprocess.Popen([sys.executable, "-m", "uvicorn", "main:app", "--port", str(port), "--log-level", "warning"], cwd=Path(__file__).parents[1], env=os.environ)
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            httpx.get(f"{url}/health")
            break
        except httpx.HTTPError:
            time.sleep(0.1)
    yield url
    process.terminate()


@pytest.mark.parametrize("visitors", [60, 120])
def test_two_hours_of_visitors_at_once_all_get_a_booking(server, db, visitors):
    db.execute("TRUNCATE bookings")
    letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

    def visit(number):
        code = "".join(letters[(number // 31**i) % 31] for i in range(6))
        key, started = str(uuid4()), time.perf_counter()
        with httpx.Client(base_url=server, timeout=30) as api:
            assert api.get("/slots", params={"code": code}).json() == {"taken": []}
            assert api.post("/holds", json={"code": code, "slot_id": "B-1035", "request_key": key}).status_code == 200
            reference = api.post("/bookings", json={"request_key": key}).json()["reference"]
            assert api.get("/bookings", params={"code": code, "reference": reference}).json()["status"] == "confirmed"
        return time.perf_counter() - started

    with ThreadPoolExecutor(visitors) as people:
        times = sorted(people.map(visit, range(visitors)))
    slowest_5 = times[int(len(times) * 0.95)]
    print(f"\n{visitors} visitors at once: middle {statistics.median(times):.2f} s, 95% within {slowest_5:.2f} s for the whole visit (4 requests)")
    assert db.execute("SELECT count(*), count(DISTINCT reference) FROM bookings WHERE status = 'confirmed'").fetchone() == (visitors, visitors)
    assert slowest_5 < 10
