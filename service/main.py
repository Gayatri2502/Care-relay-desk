"""The clinic's booking service: a 90-second hold, then one booking.

    GET  /slots?code=                      slots already taken in this demo
    POST /holds                            hold a slot for 90 seconds
    POST /holds/{request_key}/cancel       let a held slot go
    POST /bookings                         confirm a held slot
    GET  /bookings?code=&reference=        look a booking up (or &slot_id=)
    GET  /health

It stores no name, phone number, place or symptom. Each visitor has a random demo code, and
one slot can have one active hold or booking for each code.
"""

import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel, ConfigDict, Field

HOLD_SECONDS = 90
KEEP_DAYS = 30
HERE = Path(__file__).parent
SLOT_IDS = {slot["slot_id"] for entry in json.loads((HERE / "availability.json").read_text()) for slot in entry["slots"]}

Code = Annotated[str, Field(pattern=r"^[A-Z2-9]{6}$")]
SlotId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")]


def allowed_origins() -> list[str]:
    """The two sites, from SITE_ORIGINS: origins separated by commas, with no "/" at the end."""
    return [origin.strip() for origin in os.environ.get("SITE_ORIGINS", "").split(",") if origin.strip()]


@asynccontextmanager
async def lifespan(app: FastAPI):
    # prepare_threshold=None also works behind a pooler such as PgBouncer.
    pool = AsyncConnectionPool(
        os.environ["DATABASE_URL"], open=False, min_size=0, max_size=5, timeout=8,
        kwargs={"row_factory": dict_row, "prepare_threshold": None}, check=AsyncConnectionPool.check_connection,
    )
    await pool.open()
    async with pool.connection() as db:
        # Two copies may start at once. The lock lets one of them create the tables.
        await db.execute("SELECT pg_advisory_xact_lock(420417)")
        await db.execute((HERE / "schema.sql").read_text())
    app.state.pool = pool
    yield
    await pool.close()


app = FastAPI(title="Demo clinic booking service", lifespan=lifespan, docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware, allow_origins=allowed_origins(), allow_methods=["GET", "POST"], allow_headers=["Content-Type"], max_age=600,
)


class Hold(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Code
    slot_id: SlotId
    request_key: UUID


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_key: UUID


def refuse(status: int, reason: str) -> JSONResponse:
    return JSONResponse({"reason": reason}, status_code=status)


# The database's own clock decides when a hold ends, so every copy of the service agrees.
FIELDS = """code, slot_id, reference,
  CASE WHEN status = 'held' AND expires_at <= now() THEN 'expired' ELSE status END AS status,
  greatest(ceil(extract(epoch FROM expires_at - now())), 0)::int AS seconds_left"""


@app.get("/health")
async def health(request: Request):
    async with request.app.state.pool.connection() as db:
        await db.execute("SELECT 1")
    return {"ok": True}


@app.get("/slots")
async def slots(request: Request, code: Annotated[Code, Query()]):
    async with request.app.state.pool.connection() as db:
        rows = await (await db.execute(
            "SELECT slot_id FROM bookings WHERE code = %s AND (status = 'confirmed' OR (status = 'held' AND expires_at > now()))",
            [code],
        )).fetchall()
    return {"taken": [row["slot_id"] for row in rows]}


@app.post("/holds")
async def hold(request: Request, body: Hold):
    if body.slot_id not in SLOT_IDS:
        return refuse(404, "unknown_slot")
    async with request.app.state.pool.connection() as db:  # One transaction.
        await db.execute("DELETE FROM bookings WHERE created_at < now() - make_interval(days => %s)", [KEEP_DAYS])
        await db.execute(
            "UPDATE bookings SET status = 'expired' WHERE code = %s AND slot_id = %s AND status = 'held' AND expires_at <= now()",
            [body.code, body.slot_id],
        )
        # A second request at the same moment waits here, then finds the slot taken.
        await db.execute(
            """INSERT INTO bookings (code, slot_id, request_key, expires_at)
               VALUES (%s, %s, %s, now() + make_interval(secs => %s)) ON CONFLICT DO NOTHING""",
            [body.code, body.slot_id, body.request_key, HOLD_SECONDS],
        )
        mine = await (await db.execute(f"SELECT {FIELDS} FROM bookings WHERE request_key = %s", [body.request_key])).fetchone()
    if mine is None:
        return refuse(409, "taken")
    if (mine["code"], mine["slot_id"]) != (body.code, body.slot_id):
        return refuse(409, "key_reused")
    return mine


@app.post("/holds/{request_key}/cancel")
async def cancel(request: Request, request_key: UUID):
    async with request.app.state.pool.connection() as db:
        done = await db.execute(
            "UPDATE bookings SET status = 'cancelled' WHERE request_key = %s AND status = 'held'", [request_key],
        )
    return {"status": "cancelled"} if done.rowcount else refuse(409, "not_held")


@app.post("/bookings")
async def confirm(request: Request, body: Confirm):
    async with request.app.state.pool.connection() as db:
        await db.execute(
            """UPDATE bookings SET status = 'confirmed',
                 reference = 'DEMO-' || replace(slot_id, '-', '') || '-' || left(code, 3) || '-' || upper(left(request_key::text, 4))
               WHERE request_key = %s AND status = 'held' AND expires_at > now()""",
            [body.request_key],
        )
        row = await (await db.execute(f"SELECT {FIELDS} FROM bookings WHERE request_key = %s", [body.request_key])).fetchone()
    if row is None:
        return refuse(404, "unknown_hold")
    # A repeated confirmation finds its first booking here, with the same reference.
    return row if row["status"] == "confirmed" else refuse(409, row["status"])


@app.get("/bookings")
async def find(
    request: Request,
    code: Annotated[Code, Query()],
    reference: Annotated[str | None, Query(max_length=60)] = None,
    slot_id: Annotated[SlotId | None, Query()] = None,
):
    if not (reference or slot_id):
        return refuse(404, "not_found")
    async with request.app.state.pool.connection() as db:
        row = await (await db.execute(
            f"SELECT {FIELDS} FROM bookings WHERE code = %s AND status = 'confirmed' AND {'reference' if reference else 'slot_id'} = %s",
            [code, reference or slot_id],
        )).fetchone()
    return row or refuse(404, "not_found")
