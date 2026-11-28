"""Collect the raw vAMSYS payloads the public snapshot needs (GET only, ops:read)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from vamsys.client import VamsysError

from .snapshot import timestamp

# Without these the site has nothing to show. A failure raises; the CLI then retries once, then
# republishes the last good live snapshot or the preview when --fallback-preview is set (the deploy
# workflow always sets it).
REQUIRED = ("fleet", "airports", "routes", "hubs", "ranks")
# These degrade gracefully: the snapshot lists them under "unavailable" and the site hides them.
OPTIONAL = ("stats_all_time", "stats_30_days", "flight_map", "events", "pireps")

MAX_FLEETS_FOR_AIRCRAFT = 80
# Accepted PIREPs are read page by page (newest first) until the statistics window is covered, at most
# PIREP_MAX_PAGES pages of PIREP_PAGE_SIZE. When the cap is reached inside the window, the window may be
# missing PIREPs: the fetch then lists PIREPS_WINDOW_INCOMPLETE, and the owner-filter gates stay closed.
PIREP_PAGE_SIZE = 100
PIREP_MAX_PAGES = 5
PIREPS_WINDOW_INCOMPLETE = "pireps_window"

# The shape of every field snapshot.py reads from a raw collection (snapshot.RAW_FIELDS). "id" must be a
# whole number; "list" and "dict" must be that JSON type; "scalar" is a string, number, boolean or null;
# "dict-or-scalar" is either (a field whose vAMSYS shape is not yet confirmed).
# Any field may be missing or null except the identity fields in IDENTITY.
S, L, D, DS = "scalar", "list", "dict", "dict-or-scalar"
FIELD_SHAPES: dict[str, dict[str, str]] = {
    "airports": {"id": "id", "icao": S, "iata": S, "name": S, "country": D, "latitude": S, "longitude": S, "base": S},
    "fleet": {"id": "id", "code": S, "hide_in_phoenix": S, "type": S, "name": S, "max_pax": S, "max_cargo": S,
              "weight_unit": S, "image_url": S, "image_attribution": S, "image_linkback": S},
    "aircraft": {"registration": S, "hide_in_phoenix": S},
    "routes": {"hidden": S, "departure_id": S, "arrival_id": S, "fleet_ids": L, "service_days": L, "tag": L,
               "type": S, "flight_number": S, "callsign": S, "flight_distance": S, "flight_length": S,
               "departure_time": S, "start_date": S, "end_date": S, "startDate": S, "endDate": S, "remarks": S},
    "hubs": {"order": S, "name": S, "airport_ids": L, "default": S, "pilots_count": S},
    "ranks": {"level": S, "name": S, "abbreviation": S, "honorary_rank": S, "hours": S, "pireps": S, "points": S,
              "description": S, "image": S, "regular_pilots_count": S},
    "events": {"name": S, "start": S, "end": S, "tags": L, "subtype": S, "type": S, "description": S, "image": S,
               "registration_required": S, "registration_count": S, "points": S},
    "flight_map": {"departureAirport": D, "arrivalAirport": D, "booking": D, "aircraft": D, "progress": D,
                   "pilot": D, "bookingId": S, "pilot_id": S},
    "pireps": {"id": S, "status": S, "departure_airport_id": S, "arrival_airport_id": S, "flight_length": S,
               "landing_time": S, "on_blocks_time": S, "callsign": S, "flight_number": S, "fleet_id": S,
               "landing_rate": S, "booking_id": S, "pilot_id": S, "pilot": DS},
}
IDENTITY = {"airports": ("id",), "fleet": ("id",)}


class PayloadShapeError(Exception):
    """vAMSYS answered with a payload whose shape our code does not read. Names the collection only."""


def _shape_ok(value: Any, shape: str) -> bool:
    if value is None:
        return True
    if shape == "id":
        return isinstance(value, int) and not isinstance(value, bool)
    if shape == L:
        return isinstance(value, list)
    if shape == D:
        return isinstance(value, dict)
    if shape == DS:
        return isinstance(value, (dict, str, int, float, bool))
    return isinstance(value, (str, int, float, bool))


def _check_items(name: str, items: Any) -> None:
    if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
        raise PayloadShapeError(name)
    shapes, identity = FIELD_SHAPES.get(name, {}), IDENTITY.get(name, ())
    for item in items:
        for key in identity:
            if item.get(key) is None:
                raise PayloadShapeError(name)
        for key, shape in shapes.items():
            if not _shape_ok(item.get(key), shape):
                raise PayloadShapeError(name)


def validate_raw(raw: dict[str, Any]) -> None:
    """Check that every collection is shaped the way snapshot.py reads it. Raises PayloadShapeError."""
    for name in REQUIRED:
        _check_items(name, raw.get(name))
    # Statistics are read field by field with fallbacks (snapshot._stats), so only the envelope is checked.
    for name in ("stats_all_time", "stats_30_days"):
        if raw.get(name) is not None and not isinstance(raw[name], dict):
            raise PayloadShapeError(name)
    flight_map = raw.get("flight_map")
    if flight_map is not None:
        _check_items("flight_map", flight_map.get("data") if isinstance(flight_map, dict) else flight_map)
    for name in ("events", "pireps"):
        if raw.get(name) is not None:
            _check_items(name, raw[name])
    aircraft = raw.get("aircraft_by_fleet")
    if not isinstance(aircraft, dict):
        raise PayloadShapeError("aircraft")
    for planes in aircraft.values():
        _check_items("aircraft", planes)


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def pireps_window(client: Any, *, now: datetime, days: int = 30, max_pages: int = PIREP_MAX_PAGES) -> tuple[list[Any], bool]:
    """Accepted PIREPs, newest first, a page at a time, until the oldest PIREP on a page landed more than
    ``days`` days ago, there is no next page, or ``max_pages`` pages have been read. Returns the PIREPs and
    whether the window is complete (False when the page cap stopped the read inside the window). The date
    filter of /pireps is not confirmed, so the stop rule reads the landing times it gets back. Pages follow
    the same cursor contract as the client's collections (meta.next_cursor, page[cursor])."""
    since = (now - timedelta(days=days)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    items: list[Any] = []
    cursor: str | None = None
    seen: set[str] = set()
    for _page in range(max_pages):
        query: dict[str, Any] = {"filter[status]": "accepted", "sort": "-id", "page[size]": PIREP_PAGE_SIZE}
        if cursor is not None:
            query["page[cursor]"] = cursor
        payload = client.get_json("/pireps", query)
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, list):
            raise PayloadShapeError("pireps")
        items.extend(data)
        landed = [t for t in (timestamp(p.get("landing_time")) or timestamp(p.get("on_blocks_time")) for p in data if isinstance(p, dict)) if t]
        meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
        next_cursor = meta.get("next_cursor")
        if (landed and min(landed) < since) or next_cursor is None:
            return items, True
        if not isinstance(next_cursor, str) or not next_cursor or next_cursor in seen:
            raise PayloadShapeError("pireps")
        seen.add(next_cursor)
        cursor = next_cursor
    return items, False


def fetch_raw(client: Any, *, now: datetime, page_size: int = 100, window_days: int = 30) -> tuple[dict[str, Any], list[str]]:
    page = {"page[size]": page_size}
    calls: dict[str, Callable[[], Any]] = {
        "fleet": lambda: client.get_collection("/fleet", page),
        "airports": lambda: client.get_collection("/airports", page),
        "routes": lambda: client.get_collection("/routes", {**page, "filter[hidden]": "false"}),
        "hubs": lambda: client.get_collection("/hubs", page),
        "ranks": lambda: client.get_collection("/ranks", page),
        "stats_all_time": lambda: client.get_json(
            "/statistics/airline", {"from": "2000-01-01T00:00:00Z", "to": _iso(now)}
        ),
        "stats_30_days": lambda: client.get_json(
            "/statistics/airline", {"from": _iso(now - timedelta(days=30)), "to": _iso(now)}
        ),
        "flight_map": lambda: client.get_json("/flight-map"),
        "events": lambda: client.get_collection("/activities/events", {"page[size]": 50}),
        # Accepted PIREPs back to the start of the statistics window: the latest flights, the gates and
        # the leaderboard all read them.
        "pireps": lambda: pireps_window(client, now=now, days=window_days),
    }
    raw: dict[str, Any] = {}
    unavailable: list[str] = []
    for name, call in calls.items():
        try:
            raw[name] = call()
            if name == "pireps":
                raw[name], complete = raw[name]
                if not complete:
                    unavailable.append(PIREPS_WINDOW_INCOMPLETE)
        except VamsysError:
            if name in REQUIRED:
                raise
            raw[name] = None
            unavailable.append(name)
    if not isinstance(raw["fleet"], list):
        raise PayloadShapeError("fleet")

    aircraft_by_fleet: dict[int, Any] = {}
    visible = [f for f in raw["fleet"] if isinstance(f, dict) and f.get("hide_in_phoenix") is not True]
    for item in visible[:MAX_FLEETS_FOR_AIRCRAFT]:
        fleet_id = item.get("id")
        if isinstance(fleet_id, int) and not isinstance(fleet_id, bool):
            try:
                aircraft_by_fleet[fleet_id] = client.get_collection(f"/fleet/{fleet_id}/aircraft", page)
            except VamsysError:
                if "aircraft" not in unavailable:
                    unavailable.append("aircraft")
    raw["aircraft_by_fleet"] = aircraft_by_fleet
    validate_raw(raw)
    return raw, unavailable
