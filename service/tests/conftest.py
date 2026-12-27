"""Runs the service against a real PostgreSQL. Point TEST_DATABASE_URL at an empty test
database: these tests delete its rows."""

import os
import sys
from pathlib import Path

import psycopg
import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
URL = os.environ.get("TEST_DATABASE_URL")
if not URL:
    pytest.exit("Set TEST_DATABASE_URL to an empty test database first.", 2)
os.environ["DATABASE_URL"] = URL
os.environ["SITE_ORIGINS"] = "http://127.0.0.1:4173,http://localhost:4174"


@pytest.fixture
def db():
    with psycopg.connect(URL, autocommit=True) as connection:
        yield connection


@pytest.fixture
def api(db):
    from fastapi.testclient import TestClient
    from main import app

    with TestClient(app) as client:
        db.execute("TRUNCATE bookings")
        yield client
