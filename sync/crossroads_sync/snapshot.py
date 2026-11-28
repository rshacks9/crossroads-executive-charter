"""Pure transform: raw vAMSYS Operations API payloads -> public site snapshot.

Only fields on an explicit allowlist reach the snapshot. Internal remarks, pilot IDs, SimBrief
settings, NOTAMs and anything else not listed below never leave this function. Pilot usernames are
included only when the site config sets ``show_pilot_names`` to true. Flights the site config lists
under ``automation_flights`` get ``automation: true``. The snapshot carries only that flag, never the
list or its ids; the ids are not secret either, since site.config.json is in the public repository.

Routes tagged as charter-board charters or their empty legs (site.config.json ``charter_board``) go to
``charters``, never ``routes``, and only while they are open or open within the look-ahead window.

In live mode the CLI passes ``people``: the founder's own identities and the pilot IDs that asked to be
listed, from repository secrets. The founder's own flights then leave the live board and the latest
flights (unless listed under ``automation_flights``), a flight with no pilot identity is treated as his
(fail closed), and flight statistics are published only while other pilots' accepted PIREPs outnumber
his. Neither list, nor any count per pilot except opted-in pilot IDs on the leaderboard, ever reaches
the snapshot.
"""

from __future__ import annotations

import html
import json
import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Mapping

from . import SCHEMA

MAX_LIVE = 250
MAX_ROUTES = 3000
MAX_EVENTS = 12
MAX_RECENT = 12
MAX_REGISTRATIONS = 60
MAX_TEXT = 600
MAX_AUTOMATION = 500

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_TAG = re.compile(r"<[^>]*>")
_SPACE = re.compile(r"\s+")
_CODE = re.compile(r"^[A-Z0-9]{2,8}$")
_HMS = re.compile(r"^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$")
_UTC_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
ROUTE_KINDS = ("scheduled", "cargo", "charter", "training", "vfr", "repositioning", "jumpseat")
SOURCES = ("vamsys", "preview", "sample")
# site.config.json "features": one switch per v2 feature that may not exist on vAMSYS yet. A switch is
# true only once a read-back proves the feature; unknown keys are dropped.
FEATURE_KEYS = ("glex", "ratings", "badges", "founding_pilot", "rank_transfer", "scoring", "auto_accept", "claims",
                "policy_signed", "first_charter", "group_flight_event", "next_departures", "acars_page",
                "remark_notam", "auto_approval", "discord")
SCHEDULE_STATUSES = ("planned", "entered")
_MONTH = re.compile(r"^[0-9]{4}-(0[1-9]|1[0-2])$")
# The Global 6000 is published only while features.glex is true (its model gate): until then it is
# dropped from the fleet, every route's types and every division, in live and preview data alike.
GLEX = "GLEX"
MAX_CHARTERS = 20
# site.config.json charter_board.tags: the first tag marks a board charter, the second its empty leg. Board
# empty legs carry both tags, so the empty-leg tag decides, whatever the order of the route's tags.
DEFAULT_CHARTER_TAGS = ("charter-board", "empty-leg")
DEFAULT_LOOKAHEAD_H = 72
# A board route's public remark opens with its own label ("CHARTER BOARD (fictional): ..." or "EMPTY LEG
# (fictional): ..."). The site writes "Fictional client:" itself, so the label is dropped.
_BOARD_LABEL = re.compile(r"^(?:charter[ -]board|empty[ -]leg)\s*[(]fictional[)]\s*:\s*", re.I)
# site.config.json leaderboard: the statistics window, the leaderboard's pilot minimum and its rows.
DEFAULT_WINDOW_DAYS = 30
DEFAULT_MIN_OTHER_PILOTS = 3
DEFAULT_MAX_ROWS = 10


# The fields build_snapshot reads from each raw collection. fetch.validate_raw checks the shape of every
# one of them before a live snapshot is built (a test keeps the two tables in step).
RAW_FIELDS: dict[str, set[str]] = {
    "airports": {"id", "icao", "iata", "name", "country", "latitude", "longitude", "base"},
    "fleet": {"id", "code", "hide_in_phoenix", "type", "name", "max_pax", "max_cargo", "weight_unit", "image_url",
              "image_attribution", "image_linkback"},
    "aircraft": {"registration", "hide_in_phoenix"},
    "routes": {"hidden", "departure_id", "arrival_id", "fleet_ids", "service_days", "tag", "type", "flight_number",
               "callsign", "flight_distance", "flight_length", "departure_time", "start_date", "end_date",
               "startDate", "endDate", "remarks"},
    "hubs": {"order", "name", "airport_ids", "default", "pilots_count"},
    "ranks": {"level", "name", "abbreviation", "honorary_rank", "hours", "pireps", "points", "description", "image",
              "regular_pilots_count"},
    "events": {"name", "start", "end", "tags", "subtype", "type", "description", "image", "registration_required",
               "registration_count", "points"},
    "flight_map": {"departureAirport", "arrivalAirport", "booking", "aircraft", "progress", "pilot", "bookingId",
                   "pilot_id"},
    "pireps": {"id", "status", "departure_airport_id", "arrival_airport_id", "flight_length", "landing_time",
               "on_blocks_time", "callsign", "flight_number", "fleet_id", "landing_rate", "booking_id", "pilot_id",
               "pilot"},
}


class SnapshotInvalid(Exception):
    """The produced snapshot fails validate_snapshot(), the schema check of the public snapshot."""


# --------------------------------------------------------------------------- scalar helpers


def text(value: Any, limit: int = 160) -> str | None:
    """One line of plain text of at most ``limit`` characters. Longer text ends in "…" at a word boundary."""
    if not isinstance(value, str):
        return None
    cleaned = _SPACE.sub(" ", _CONTROL.sub("", value)).strip()
    if not cleaned:
        return None
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[: limit - 1]
    # Never stop inside a word: drop a partial last word, unless the text is one long word.
    if cleaned[limit - 1] != " " and " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:") + "…"


def plain_text(value: Any, limit: int = MAX_TEXT) -> str | None:
    """Strip markup from vAMSYS rich text so the site never renders source HTML."""
    if not isinstance(value, str):
        return None
    stripped = _TAG.sub(" ", value)
    return text(html.unescape(stripped), limit)


def integer(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and math.isfinite(value):
        return int(round(value))
    return None


def number(value: Any, digits: int = 4) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(float(value)):
        return None
    return round(float(value), digits)


def code(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    candidate = value.strip().upper()
    return candidate if _CODE.match(candidate) else None


def https_url(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if candidate.startswith("https://") and len(candidate) <= 500 and not _CONTROL.search(candidate):
        return candidate
    return None


def timestamp(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def minutes_from_hms(value: Any) -> int | None:
    if not isinstance(value, str):
        return None
    match = _HMS.match(value.strip())
    if not match:
        return None
    hours, minutes, seconds = match.group(1), match.group(2), match.group(3) or "0"
    return int(hours) * 60 + int(minutes) + (1 if int(seconds) >= 30 else 0)


def _day(value: Any) -> str | None:
    """A calendar date written YYYY-MM-DD, or None."""
    if not isinstance(value, str) or not _DATE.match(value.strip()):
        return None
    try:
        return date.fromisoformat(value.strip()).isoformat()
    except ValueError:
        return None


def _route_moment(value: Any, *, end: bool) -> str | None:
    """A route start or end date. A date alone (YYYY-MM-DD) starts at 00:00:00Z and ends at 23:59:59Z
    that day; a date-time without a zone is read as UTC."""
    if not isinstance(value, str) or not value.strip():
        return None
    day = _day(value)
    if day is not None:
        return f"{day}T23:59:59Z" if end else f"{day}T00:00:00Z"
    return timestamp(value)


def _lat(value: Any) -> float | None:
    result = number(value, 5)
    return result if result is not None and -90 <= result <= 90 else None


def _lon(value: Any) -> float | None:
    result = number(value, 5)
    return result if result is not None and -180 <= result <= 180 else None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _data(payload: Any) -> Any:
    return payload.get("data") if isinstance(payload, dict) else None


def _record_id(value: Any) -> int | None:
    """A vAMSYS record id (a booking or a PIREP): a positive whole number, or None."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


class _Automation:
    """The flights site.config.json lists under ``automation_flights``: flown with the founder's
    automation tools, which he monitors. An entry names the vAMSYS booking (``booking_id``), the filed
    PIREP (``pirep_id``), or both. A booking id matches the flight in the air (the flight map's
    ``bookingId``) and the PIREP filed from that booking (its ``booking_id``, which vAMSYS can leave
    empty). Callsigns and dates are never matched: every pilot who flies a route uses its callsign, so
    they would label other pilots' flights too. The snapshot only says yes or no per flight."""

    def __init__(self, entries: Any) -> None:
        self.bookings: set[int] = set()
        self.pireps: set[int] = set()
        for entry in _dicts(entries)[:MAX_AUTOMATION]:
            booking, pirep = _record_id(entry.get("booking_id")), _record_id(entry.get("pirep_id"))
            if booking is not None:
                self.bookings.add(booking)
            if pirep is not None:
                self.pireps.add(pirep)

    def flags(self, *, booking_id: Any = None, pirep_id: Any = None) -> bool:
        """True for a flight from a listed booking, or a listed PIREP."""
        booking, pirep = _record_id(booking_id), _record_id(pirep_id)
        return (booking is not None and booking in self.bookings) or (pirep is not None and pirep in self.pireps)


class People:
    """Who is who, for the owner filter and the leaderboard (live mode only). ``owner``: the founder's own
    identities on the new airline (pilot ID, and optionally the internal pilot id and username vAMSYS
    uses), upper-cased. ``opt_in``: the pilot IDs of pilots who asked to be listed on the leaderboard.
    Both come from repository secrets through the CLI; neither ever reaches the snapshot."""

    def __init__(self, owner: Iterable[str] = (), opt_in: Iterable[str] = ()) -> None:
        self.owner = {t.strip().upper() for t in owner if isinstance(t, str) and t.strip()}
        self.opt_in = {t.strip().upper() for t in opt_in if isinstance(t, str) and t.strip()}


def _identities(item: Mapping[str, Any]) -> set[str]:
    """Every pilot identity a live flight or a PIREP carries, upper-cased: the pilot object's id, pilot ID
    and username, and a top-level pilot_id. Which of these vAMSYS sends is not yet confirmed, so all are read."""
    found: set[str] = set()
    pilot = item.get("pilot")
    values: list[Any] = [item.get("pilot_id")]
    if isinstance(pilot, dict):
        values += [pilot.get("id"), pilot.get("pilot_id"), pilot.get("username")]
    else:
        values.append(pilot)
    for value in values:
        if isinstance(value, bool) or not isinstance(value, (int, str)):
            continue
        token = str(value).strip().upper()
        if token and len(token) <= 64:
            found.add(token)
    return found


def _hidden_by_owner_filter(identities: set[str], people: People | None, flagged: bool) -> str | None:
    """Why a live flight or PIREP stays off the public site, or None to keep it. Preview and sample data
    pass no people and keep everything. In live mode a flight listed under automation_flights always stays
    (labelled); without the owner list nothing else does (fail closed); a flight with no pilot identity
    is treated as the founder's; and the founder's own flights go."""
    if people is None or flagged:
        return None
    if not people.owner:
        return "owner_filter"
    if not identities:
        return "no_identity"
    if identities & people.owner:
        return "owner"
    return None


def pilot_id_pattern(site: Mapping[str, Any]) -> re.Pattern[str] | None:
    """site.config.json leaderboard.pilot_id_pattern, only if it compiles and is anchored (^...$)."""
    board = site.get("leaderboard") if isinstance(site.get("leaderboard"), dict) else {}
    pattern = board.get("pilot_id_pattern")
    if not isinstance(pattern, str) or not pattern.startswith("^") or not pattern.endswith("$") or len(pattern) > 80:
        return None
    try:
        return re.compile(pattern)
    except re.error:
        return None


# --------------------------------------------------------------------------- builder


class _Airports:
    """Collects only the airports the snapshot actually references."""

    def __init__(self, raw_airports: Iterable[dict[str, Any]]) -> None:
        self.by_id: dict[int, dict[str, Any]] = {}
        for item in raw_airports:
            identifier = integer(item.get("id"))
            icao = code(item.get("icao"))
            if identifier is None or icao is None:
                continue
            country = item.get("country") if isinstance(item.get("country"), dict) else {}
            self.by_id[identifier] = {
                "icao": icao,
                "iata": code(item.get("iata")),
                "name": text(item.get("name"), 120) or icao,
                "country": text(country.get("name"), 80),
                "lat": _lat(item.get("latitude")),
                "lon": _lon(item.get("longitude")),
                "base": item.get("base") is True,
            }
        self.used: dict[str, dict[str, Any]] = {}

    def icao_for(self, airport_id: Any) -> str | None:
        identifier = integer(airport_id)
        record = self.by_id.get(identifier) if identifier is not None else None
        if record is None:
            return None
        self.used.setdefault(record["icao"], record)
        return record["icao"]

    def add_live(self, airport: Any) -> str | None:
        if not isinstance(airport, dict):
            return None
        icao = code(airport.get("icao")) or code(airport.get("identifier"))
        if icao is None:
            return None
        if icao not in self.used:
            country = airport.get("country") if isinstance(airport.get("country"), dict) else {}
            self.used[icao] = {
                "icao": icao,
                "iata": code(airport.get("iata")),
                "name": text(airport.get("name"), 120) or icao,
                "country": text(country.get("name"), 80),
                "lat": _lat(airport.get("lat")),
                "lon": _lon(airport.get("lon")),
                "base": False,
            }
        return icao


def _stats(payload: Any) -> dict[str, Any] | None:
    data = _data(payload)
    if not isinstance(data, dict):
        return None
    pireps = data.get("pireps") if isinstance(data.get("pireps"), dict) else {}
    flight = data.get("flightTime") if isinstance(data.get("flightTime"), dict) else {}
    transport = data.get("transport") if isinstance(data.get("transport"), dict) else {}
    period = data.get("period") if isinstance(data.get("period"), dict) else {}
    seconds = integer(flight.get("seconds"))
    return {
        "from": timestamp(period.get("from")),
        "to": timestamp(period.get("to")),
        "flights": integer(pireps.get("accepted")),
        "flight_hours": round(seconds / 3600) if seconds is not None and seconds >= 0 else None,
        "passengers": integer(transport.get("passengers")),
        "cargo": integer(transport.get("cargo")),
        "distance": integer(transport.get("distanceFlown")),
        "average_landing_rate": integer(pireps.get("averageLandingRate")),
    }


def _fleet(raw_fleet: list[dict[str, Any]], aircraft_by_fleet: Mapping[Any, Any]) -> tuple[list[dict[str, Any]], dict[int, str]]:
    fleet: list[dict[str, Any]] = []
    codes: dict[int, str] = {}
    for item in raw_fleet:
        identifier = integer(item.get("id"))
        fleet_code = code(item.get("code"))
        if identifier is None or fleet_code is None:
            continue
        if item.get("hide_in_phoenix") is True:
            # A hidden fleet leaves route types and flights too, not only the fleet list.
            continue
        codes[identifier] = fleet_code
        aircraft = _dicts(aircraft_by_fleet.get(identifier, aircraft_by_fleet.get(str(identifier))))
        visible = [plane for plane in aircraft if plane.get("hide_in_phoenix") is not True]
        registrations = sorted({reg for reg in (text(p.get("registration"), 12) for p in visible) if reg})
        kind = item.get("type") if item.get("type") in ("pax", "cargo", "pax-cargo", "pax-containers", "cargo-containers") else None
        fleet.append(
            {
                "code": fleet_code,
                "name": text(item.get("name"), 80) or fleet_code,
                "type": kind,
                "max_pax": integer(item.get("max_pax")),
                "max_cargo": integer(item.get("max_cargo")),
                "weight_unit": item.get("weight_unit") if item.get("weight_unit") in ("lbs", "kg") else None,
                "aircraft_count": len(visible),
                "registrations": registrations[:MAX_REGISTRATIONS],
                "image": https_url(item.get("image_url")),
                "image_attribution": text(item.get("image_attribution"), 160),
                "image_link": https_url(item.get("image_linkback")),
            }
        )
    fleet.sort(key=lambda entry: (-entry["aircraft_count"], entry["name"]))
    return fleet, codes


def charter_board(site: Mapping[str, Any]) -> tuple[dict[str, str], int]:
    """site.config.json charter_board: which route tag marks a board charter (the first tag) and which its
    empty leg (the second), lower-cased, and how many hours ahead a charter is listed. Never published.
    A route with both tags is an empty leg (see ``_board_kind``)."""
    board = site.get("charter_board") if isinstance(site.get("charter_board"), dict) else {}
    tags = board.get("tags") if isinstance(board.get("tags"), list) else list(DEFAULT_CHARTER_TAGS)
    kinds: dict[str, str] = {}
    for tag, kind in zip(tags[:2], ("charter", "empty_leg")):
        if isinstance(tag, str) and tag.strip():
            kinds[tag.strip().lower()] = kind
    return kinds, _bounded(board.get("lookahead_h"), 1, 24 * 14) or DEFAULT_LOOKAHEAD_H


def _board_kind(raw_tags: list[Any], charter_kinds: Mapping[str, str]) -> str | None:
    """The board kind of a route: empty_leg when it carries the empty-leg tag, else charter when it carries
    the charter tag, else None. Decided by tag, never by the order the route lists its tags in: the
    board's empty legs carry both tags ("executive, charter-board, empty-leg")."""
    found = {charter_kinds[t.strip().lower()] for t in raw_tags if isinstance(t, str) and t.strip().lower() in charter_kinds}
    if "empty_leg" in found:
        return "empty_leg"
    return "charter" if "charter" in found else None


def _board_remark(value: Any) -> str | None:
    """A board route's public remark without its own "CHARTER BOARD (fictional):" label."""
    remark = plain_text(value, 200)
    return (_BOARD_LABEL.sub("", remark, count=1) or None) if remark else None


def _routes(
    raw_routes: list[dict[str, Any]],
    airports: _Airports,
    fleet_codes: Mapping[int, str],
    now: datetime,
    board: tuple[dict[str, str], int] = ({}, DEFAULT_LOOKAHEAD_H),
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The visible, unexpired routes, and apart from them the charter-board rows (``board``: tag to kind,
    look-ahead hours) that are open now or open within the look-ahead window."""
    routes: list[dict[str, Any]] = []
    charters: list[dict[str, Any]] = []
    charter_kinds, lookahead_h = board
    current = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    horizon = (now + timedelta(days=365)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    soon = (now + timedelta(hours=lookahead_h)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for item in raw_routes:
        if item.get("hidden") is True:
            continue
        start = _route_moment(item.get("start_date") or item.get("startDate"), end=False)
        end = _route_moment(item.get("end_date") or item.get("endDate"), end=True)
        # Expired routes go; so do routes that start more than a year from now.
        if (end is not None and end < current) or (start is not None and start > horizon):
            continue
        origin = airports.icao_for(item.get("departure_id"))
        destination = airports.icao_for(item.get("arrival_id"))
        if origin is None or destination is None:
            continue
        types = sorted(
            {fleet_codes[fid] for fid in (integer(v) for v in (item.get("fleet_ids") or [])) if fid in fleet_codes}
        )
        days = [text(str(day), 12) for day in (item.get("service_days") or []) if isinstance(day, (str, int)) and not isinstance(day, bool)]
        raw_tags = item.get("tag") if isinstance(item.get("tag"), list) else []
        kind = item.get("type") if item.get("type") in ROUTE_KINDS else "scheduled"
        board_kind = _board_kind(raw_tags, charter_kinds)
        if board_kind is not None:
            # A board charter: listed only while open or opening within the look-ahead, never in "routes".
            if start is None or start <= soon:
                charters.append(
                    {
                        "kind": board_kind,
                        "callsign": text(item.get("callsign"), 12),
                        "flight_number": text(item.get("flight_number"), 12),
                        "from": origin,
                        "to": destination,
                        "types": types,
                        "start": start,
                        "end": end,
                        "departure_time": text(item.get("departure_time"), 8),
                        "distance_nm": integer(item.get("flight_distance")),
                        # The public remark only (the fictional, generic client); internal remarks are never read.
                        "remarks": _board_remark(item.get("remarks")),
                        "source": "route",
                    }
                )
            continue
        routes.append(
            {
                "kind": kind,
                "tags": [t for t in (text(tag, 30) for tag in raw_tags if isinstance(tag, str)) if t][:6],
                "flight_number": text(item.get("flight_number"), 12),
                "callsign": text(item.get("callsign"), 12),
                "from": origin,
                "to": destination,
                "distance_nm": integer(item.get("flight_distance")),
                "duration_min": minutes_from_hms(item.get("flight_length")),
                "departure_time": text(item.get("departure_time"), 8),
                "types": types,
                "days": [day for day in days if day],
                "start": start,
                "end": end,
            }
        )
        if len(routes) >= MAX_ROUTES:
            break
    routes.sort(key=lambda r: (r["from"], r["to"], r["flight_number"] or ""))
    # Open charters first (by closing time), then the ones still to open (by opening time).
    charters.sort(key=lambda c: (0, c["end"] or "9999", c["callsign"] or "") if (c["start"] or "") <= current else (1, c["start"], c["callsign"] or ""))
    return routes, charters[:MAX_CHARTERS]


def _hubs(raw_hubs: list[dict[str, Any]], airports: _Airports) -> list[dict[str, Any]]:
    hubs = []
    for item in sorted(raw_hubs, key=lambda h: (integer(h.get("order")) or 0, str(h.get("name")))):
        name = text(item.get("name"), 80)
        if not name:
            continue
        icaos = [icao for icao in (airports.icao_for(a) for a in (item.get("airport_ids") or [])) if icao]
        hubs.append(
            {
                "name": name,
                "default": item.get("default") is True,
                "pilots": integer(item.get("pilots_count")),
                "airports": icaos,
            }
        )
    return hubs


def _ranks(raw_ranks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ranks = []
    for item in sorted(raw_ranks, key=lambda r: integer(r.get("level")) or 0):
        name = text(item.get("name"), 60)
        if not name:
            continue
        ranks.append(
            {
                "level": integer(item.get("level")),
                "name": name,
                "abbreviation": text(item.get("abbreviation"), 12),
                "honorary": item.get("honorary_rank") is True,
                "hours": integer(item.get("hours")),
                "flights": integer(item.get("pireps")),
                "points": integer(item.get("points")),
                "description": plain_text(item.get("description"), 280),
                "image": https_url(item.get("image")),
                "pilots": integer(item.get("regular_pilots_count")),
            }
        )
    return ranks


def _events(raw_events: list[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    current = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    events = []
    for item in raw_events:
        name = text(item.get("name"), 120)
        start = timestamp(item.get("start"))
        end = timestamp(item.get("end"))
        if not name or (end is not None and end < current):
            continue
        tags = item.get("tags") if isinstance(item.get("tags"), list) else []
        events.append(
            {
                "name": name,
                "kind": text(item.get("subtype"), 40) or text(item.get("type"), 40),
                "description": plain_text(item.get("description"), MAX_TEXT),
                "start": start,
                "end": end,
                "image": https_url(item.get("image")),
                "tags": [t for t in (text(tag, 30) for tag in tags if isinstance(tag, str)) if t][:6],
                "registration_required": item.get("registration_required") is True,
                "registrations": integer(item.get("registration_count")),
                "points": integer(item.get("points")),
            }
        )
    events.sort(key=lambda e: (e["start"] or "9999", e["name"]))
    return events[:MAX_EVENTS]


def _live(
    raw_live: list[dict[str, Any]],
    airports: _Airports,
    show_pilots: bool,
    automation: _Automation,
    people: People | None = None,
    notes: set[str] | None = None,
) -> list[dict[str, Any]]:
    flights = []
    for item in raw_live[:MAX_LIVE]:
        flagged = automation.flags(booking_id=item.get("bookingId"))
        hidden = _hidden_by_owner_filter(_identities(item), people, flagged)
        if hidden is not None:
            if hidden == "no_identity" and notes is not None:
                notes.add("live_pilots")
            continue
        origin = airports.add_live(item.get("departureAirport"))
        destination = airports.add_live(item.get("arrivalAirport"))
        if origin is None or destination is None:
            continue
        booking = item.get("booking") if isinstance(item.get("booking"), dict) else {}
        aircraft = item.get("aircraft") if isinstance(item.get("aircraft"), dict) else {}
        progress = item.get("progress") if isinstance(item.get("progress"), dict) else {}
        pilot = item.get("pilot") if isinstance(item.get("pilot"), dict) else {}
        rank = pilot.get("rank") if isinstance(pilot.get("rank"), dict) else {}
        location = progress.get("location") if isinstance(progress.get("location"), dict) else {}
        lat = _lat(progress.get("latitude"))
        lon = _lon(progress.get("longitude"))
        if lat is None or lon is None:
            lat, lon = _lat(location.get("lat")), _lon(location.get("lon"))
        callsign = text(booking.get("callsign"), 12)
        eta = timestamp(progress.get("estimatedArrivalTime")) or timestamp(progress.get("eta"))
        flights.append(
            {
                "callsign": callsign,
                "flight_number": text(booking.get("flightNumber"), 12),
                "from": origin,
                "to": destination,
                "phase": text(progress.get("currentPhase"), 30),
                "aircraft": code(aircraft.get("code")) or text(aircraft.get("type"), 12),
                "aircraft_name": text(aircraft.get("name"), 60),
                "registration": text(aircraft.get("registration"), 12),
                "pilot": text(pilot.get("username"), 40) if show_pilots else None,
                "rank": text(rank.get("abbreviation"), 12),
                "network": text(booking.get("network"), 20),
                "lat": lat,
                "lon": lon,
                "altitude_ft": integer(progress.get("altitude")),
                "groundspeed_kt": integer(progress.get("groundSpeed")),
                "heading": integer(progress.get("magneticHeading")),
                "route_nm": integer(progress.get("routeDistance")),
                "remaining_nm": integer(progress.get("distanceRemaining")),
                "eta": eta,
                "automation": flagged,
            }
        )
    return flights


def _recent(
    raw_pireps: list[dict[str, Any]],
    airports: _Airports,
    fleet_codes: Mapping[int, str],
    automation: _Automation,
    people: People | None = None,
    notes: set[str] | None = None,
) -> list[dict[str, Any]]:
    recent = []
    for item in raw_pireps:
        if item.get("status") != "accepted":
            continue
        hidden = _hidden_by_owner_filter(_identities(item), people, automation.flags(booking_id=item.get("booking_id"), pirep_id=item.get("id")))
        if hidden is not None:
            if hidden == "no_identity" and notes is not None:
                notes.add("pirep_pilots")
            continue
        origin = airports.icao_for(item.get("departure_airport_id"))
        destination = airports.icao_for(item.get("arrival_airport_id"))
        if origin is None or destination is None:
            continue
        seconds = integer(item.get("flight_length"))
        landed = timestamp(item.get("landing_time")) or timestamp(item.get("on_blocks_time"))
        recent.append(
            {
                "callsign": text(item.get("callsign"), 12),
                "flight_number": text(item.get("flight_number"), 12),
                "from": origin,
                "to": destination,
                "aircraft": fleet_codes.get(integer(item.get("fleet_id")) or -1),
                "landing_rate": integer(item.get("landing_rate")),
                "duration_min": round(seconds / 60) if seconds is not None and seconds >= 0 else None,
                "landed": landed,
                "automation": automation.flags(booking_id=item.get("booking_id"), pirep_id=item.get("id")),
            }
        )
    recent.sort(key=lambda r: r["landed"] or "", reverse=True)
    return recent[:MAX_RECENT]


def _leaderboard_settings(site: Mapping[str, Any]) -> tuple[int, int, int]:
    board = site.get("leaderboard") if isinstance(site.get("leaderboard"), dict) else {}
    return (
        _bounded(board.get("window_days"), 1, 90) or DEFAULT_WINDOW_DAYS,
        _bounded(board.get("min_other_pilots"), 1, 50) or DEFAULT_MIN_OTHER_PILOTS,
        _bounded(board.get("max_rows"), 1, 50) or DEFAULT_MAX_ROWS,
    )


def _window_pireps(raw_pireps: list[dict[str, Any]], now: datetime, days: int) -> list[dict[str, Any]]:
    """Accepted PIREPs that landed in the last ``days`` days."""
    since = (now - timedelta(days=days)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    current = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    window = []
    for item in raw_pireps:
        landed = timestamp(item.get("landing_time")) or timestamp(item.get("on_blocks_time"))
        if item.get("status") == "accepted" and landed is not None and since <= landed <= current:
            window.append(item)
    return window


def _hours(pireps: Iterable[dict[str, Any]]) -> float:
    seconds = sum(s for s in (integer(p.get("flight_length")) for p in pireps) if s is not None and s >= 0)
    return round(seconds / 3600, 1)


def _gates(window: list[dict[str, Any]], people: People | None, min_other_pilots: int) -> dict[str, bool]:
    """Statistics are published only while other pilots' accepted PIREPs in the window outnumber the
    founder's; the leaderboard also needs ``min_other_pilots`` other pilots. Preview and sample data, and
    live data without the owner list, keep both closed. A PIREP with no pilot identity counts as his."""
    if people is None or not people.owner:
        return {"stats": False, "leaderboard": False}
    others = [p for p in window if _identities(p) and not (_identities(p) & people.owner)]
    distinct = {min(_identities(p)) for p in others}
    stats = len(others) > len(window) - len(others) and len(distinct) >= 1
    return {"stats": stats, "leaderboard": stats and len(distinct) >= min_other_pilots}


def _leaderboard(
    window: list[dict[str, Any]], people: People, pattern: re.Pattern[str] | None, window_days: int, max_rows: int
) -> dict[str, Any]:
    """Accepted flights per pilot in the window, the founder excluded. A pilot is named only by a pilot ID
    that matches ``pattern`` and is on the opt-in list; everyone else is merged into one ``others`` line,
    shown only when it covers at least two pilots (one anonymous row could be told apart)."""
    groups: dict[str, list[dict[str, Any]]] = {}
    for item in window:
        identities = _identities(item)
        if identities and not (identities & people.owner):
            groups.setdefault(min(identities), []).append(item)
    rows, others = [], []
    for key, pireps in groups.items():
        identities = set().union(*(_identities(p) for p in pireps))
        listed = sorted(i for i in identities if i in people.opt_in and pattern is not None and pattern.match(i))
        if listed:
            pilot = pireps[0].get("pilot") if isinstance(pireps[0].get("pilot"), dict) else {}
            rank = pilot.get("rank") if isinstance(pilot.get("rank"), dict) else {}
            rows.append({"pilot": listed[0], "rank": text(rank.get("abbreviation"), 12), "flights": len(pireps), "hours": _hours(pireps), "_key": key})
        else:
            others.append(pireps)
    rows.sort(key=lambda r: (-r["flights"], -r["hours"], r["_key"]))
    for row in rows:
        del row["_key"]
    merged = None
    if len(others) >= 2:
        flat = [p for group in others for p in group]
        merged = {"pilots": len(others), "flights": len(flat), "hours": _hours(flat)}
    return {"window_days": window_days, "rows": rows[:max_rows], "others": merged}


def _divisions(value: Any, glex: bool = False) -> list[dict[str, Any]]:
    """Operating divisions from site.config.json; fleets are matched to them by ICAO type code. While
    features.glex is false the Global 6000 is left out and the plain summary is used; once it is true,
    ``summary_glex`` (the summary that names the Global 6000) replaces it when set."""
    divisions = []
    for item in _dicts(value)[:8]:
        name = text(item.get("name"), 40)
        if not name:
            continue
        fleets = [c for c in (code(v) for v in (item.get("fleets") or [])) if c and (glex or c != GLEX)]
        summary = text(item.get("summary_glex"), 320) if glex else None
        divisions.append(
            {
                "name": name,
                "summary": summary or text(item.get("summary"), 320),
                "base": code(item.get("base")),
                "fleets": fleets,
            }
        )
    return divisions


def _sim_aircraft(value: Any) -> dict[str, str]:
    """Which simulator aircraft each fleet type is flown in, keyed by ICAO type code."""
    if not isinstance(value, dict):
        return {}
    result = {}
    for key, label in list(value.items())[:40]:
        type_code, name = code(key), text(label, 80)
        if type_code and name:
            result[type_code] = name
    return result


def _group_flight(value: Any) -> dict[str, str] | None:
    """The weekly group flight from site.config.json: a weekday and a UTC time, e.g. Sunday at 20:00,
    and the date of the first one (``first``, YYYY-MM-DD) once it is set. A first date on another
    weekday is left out."""
    if not isinstance(value, dict):
        return None
    day, utc = value.get("weekday"), value.get("utc")
    if not isinstance(day, str) or not isinstance(utc, str):
        return None
    weekday = next((d for d in WEEKDAYS if d.lower() == day.strip().lower()), None)
    if weekday is None or not _UTC_TIME.match(utc.strip()):
        return None
    flight: dict[str, Any] = {"weekday": weekday, "utc": utc.strip()}
    first = _day(value.get("first"))
    if first is not None and WEEKDAYS[date.fromisoformat(first).weekday()] == weekday:
        flight["first"] = first
    window_end = value.get("window_end_utc")
    if isinstance(window_end, str) and _UTC_TIME.match(window_end.strip()):
        flight["window_end_utc"] = window_end.strip()
    # True while the founder's weekly flight is flown by automation, so the copy carries the label.
    if value.get("automation") is True:
        flight["automation"] = True
    return flight


def features(value: Any) -> dict[str, bool]:
    """The 16 known feature switches, each true only when the config says exactly true."""
    given = value if isinstance(value, dict) else {}
    return {key: given.get(key) is True for key in FEATURE_KEYS}


def _bounded(value: Any, low: int, high: int) -> int | None:
    whole = value if isinstance(value, int) and not isinstance(value, bool) else None
    return whole if whole is not None and low <= whole <= high else None


def _vamsys_settings(value: Any) -> dict[str, int | None]:
    given = value if isinstance(value, dict) else {}
    return {
        "booking_validity_h": _bounded(given.get("booking_validity_h"), 1, 72),
        "pirep_reply_days": _bounded(given.get("pirep_reply_days"), 1, 30),
    }


def site_settings(site: Mapping[str, Any]) -> dict[str, Any]:
    switches = features(site.get("features"))
    status = site.get("schedule_status")
    opened = site.get("va_opened")
    return {
        "divisions": _divisions(site.get("divisions"), switches["glex"]),
        "sim_aircraft": _sim_aircraft(site.get("sim_aircraft")),
        "name": text(site.get("name"), 80) or "Crossroads Executive & Charter",
        "short_name": text(site.get("short_name"), 30) or "Crossroads",
        "tagline": text(site.get("tagline"), 160),
        "join_url": https_url(site.get("join_url")),
        "pilot_login_url": https_url(site.get("pilot_login_url")),
        "discord_url": https_url(site.get("discord_url")),
        "contact_email": text(site.get("contact_email"), 120),
        "group_flight": _group_flight(site.get("group_flight")),
        "features": switches,
        # "planned" until the route file has been compared with the vAMSYS route export, then "entered".
        "schedule_status": status if status in SCHEDULE_STATUSES else "planned",
        "va_opened": opened.strip() if isinstance(opened, str) and _MONTH.match(opened.strip()) else None,
        "vamsys_settings": _vamsys_settings(site.get("vamsys_settings")),
    }


def build_snapshot(
    raw: Mapping[str, Any],
    site: Mapping[str, Any],
    *,
    now: datetime,
    source: str,
    unavailable: Iterable[str] = (),
    people: People | None = None,
) -> dict[str, Any]:
    """The public snapshot. ``people`` is passed in live mode only (the CLI reads it from repository
    secrets); preview and sample data pass none, so nothing is filtered and both gates stay closed."""
    if source not in SOURCES:
        raise ValueError(f"source must be one of {SOURCES}")
    if source != "vamsys":
        people = None
    unavailable = list(unavailable)
    notes: set[str] = set()
    airports = _Airports(_dicts(raw.get("airports")))
    fleet, fleet_codes = _fleet(_dicts(raw.get("fleet")), raw.get("aircraft_by_fleet") or {})
    routes, charters = _routes(_dicts(raw.get("routes")), airports, fleet_codes, now, charter_board(site))
    if not features(site.get("features"))["glex"]:
        fleet = [f for f in fleet if f["code"] != GLEX]
        for route in routes + charters:
            route["types"] = [t for t in route["types"] if t != GLEX]
    hubs = _hubs(_dicts(raw.get("hubs")), airports)
    automation = _Automation(site.get("automation_flights"))
    live = _live(_dicts(_data(raw.get("flight_map")) or raw.get("flight_map")), airports, site.get("show_pilot_names") is True, automation, people, notes)
    recent = _recent(_dicts(raw.get("pireps")), airports, fleet_codes, automation, people, notes)
    window_days, min_other_pilots, max_rows = _leaderboard_settings(site)
    window = _window_pireps(_dicts(raw.get("pireps")), now, window_days)
    gates = _gates(window, people, min_other_pilots)
    if "pireps_window" in unavailable:
        # The PIREP read stopped at its page cap inside the window, so other pilots' share cannot be proven.
        gates = {"stats": False, "leaderboard": False}
    stats = {"all_time": _stats(raw.get("stats_all_time")), "last_30_days": _stats(raw.get("stats_30_days"))}
    activity: dict[str, Any] = {"flights_30d": None, "hours_30d": None}
    if people is not None and not gates["stats"]:
        # Live statistics stay off the site until other pilots' flights outnumber the founder's.
        stats = {"all_time": None, "last_30_days": None}
    elif gates["stats"]:
        activity = {"flights_30d": len(window), "hours_30d": _hours(window)}
    leaderboard = None
    if gates["leaderboard"] and people is not None:
        leaderboard = _leaderboard(window, people, pilot_id_pattern(site), window_days, max_rows)
    return {
        "schema": SCHEMA,
        "source": source,
        "generated_at": now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "unavailable": sorted(set(unavailable) | notes),
        "airline": site_settings(site),
        "stats": stats,
        "live": live,
        "fleet": fleet,
        "routes": routes,
        "charters": charters,
        "hubs": hubs,
        "ranks": _ranks(_dicts(raw.get("ranks"))),
        "events": _events(_dicts(raw.get("events")), now),
        "recent_flights": recent,
        "airports": dict(sorted(airports.used.items())),
        "gates": gates,
        "activity": activity,
        "leaderboard": leaderboard,
        # Set by the CLI when a live run publishes the last good snapshot or the preview instead.
        "fallback_since": None,
    }


_TOP_LEVEL: dict[str, type | tuple[type, ...]] = {
    "schema": str, "source": str, "generated_at": str, "unavailable": list, "airline": dict, "stats": dict,
    "live": list, "fleet": list, "routes": list, "charters": list, "hubs": list, "ranks": list, "events": list,
    "recent_flights": list, "airports": dict, "gates": dict, "activity": dict,
}
_LEADER_ROW_KEYS = {"pilot", "rank", "flights", "hours"}


def validate_snapshot(snapshot: Any, site: Mapping[str, Any] | None = None, people: People | None = None) -> None:
    """Check a snapshot against the public schema before it is published. Raises SnapshotInvalid. With
    ``site`` the leaderboard's pilot IDs must match its pattern; with ``people`` no owner identity and no
    pilot ID that did not opt in may appear anywhere in the document."""
    def fail(reason: str) -> None:
        raise SnapshotInvalid(reason)

    _check_core(snapshot, fail)
    gates = snapshot["gates"]
    if set(gates) != {"stats", "leaderboard"} or not all(isinstance(v, bool) for v in gates.values()):
        fail("gates")
    keys = lambda r: (r.get("callsign"), r.get("from"), r.get("to"))  # noqa: E731
    if not all(isinstance(c, dict) and c.get("kind") in ("charter", "empty_leg") for c in snapshot["charters"]):
        fail("charters")
    if {keys(r) for r in snapshot["routes"]} & {keys(c) for c in snapshot["charters"]}:
        fail("charters")
    board = snapshot.get("leaderboard")
    if board is not None:
        if not gates["leaderboard"] or not isinstance(board, dict) or not isinstance(board.get("rows"), list):
            fail("leaderboard")
        pattern = pilot_id_pattern(site) if site is not None else None
        for row in board["rows"]:
            if not isinstance(row, dict) or set(row) != _LEADER_ROW_KEYS or not isinstance(row.get("pilot"), str):
                fail("leaderboard")
            if site is not None and (pattern is None or not pattern.match(row["pilot"])):
                fail("leaderboard")
            if people is not None and row["pilot"].upper() not in people.opt_in:
                fail("leaderboard")
    if people is not None and people.owner:
        # Tokens with a letter in them (pilot IDs, usernames): a bare internal number could equal any
        # distance or count in the document, so it is matched only where it is used, in the filters.
        published = json.dumps(snapshot, ensure_ascii=False).upper()
        words = [t for t in people.owner if len(t) >= 3 and re.search(r"[A-Z]", t)]
        if any(re.search(r"(?<![A-Z0-9])" + re.escape(token) + r"(?![A-Z0-9])", published) for token in words):
            fail("owner")


def _check_core(snapshot: Any, fail: Any) -> None:
    """The envelope and the collections every schema-2 snapshot has."""

    if not isinstance(snapshot, dict):
        fail("not an object")
    for key, kind in _TOP_LEVEL.items():
        if not isinstance(snapshot.get(key), kind):
            fail(key)
    if snapshot["schema"] != SCHEMA:
        fail("schema")
    if snapshot["source"] not in SOURCES:
        fail("source")
    if timestamp(snapshot["generated_at"]) is None:
        fail("generated_at")
    if snapshot.get("fallback_since") is not None and timestamp(snapshot.get("fallback_since")) is None:
        fail("fallback_since")
    if not isinstance(snapshot["airline"].get("name"), str) or not isinstance(snapshot["airline"].get("divisions"), list):
        fail("airline")
    for name in ("live", "fleet", "routes", "hubs", "ranks", "events", "recent_flights"):
        if not all(isinstance(item, dict) for item in snapshot[name]):
            fail(name)
    if not all(isinstance(f.get("code"), str) and isinstance(f.get("registrations"), list) for f in snapshot["fleet"]):
        fail("fleet")
    for route in snapshot["routes"]:
        if not (isinstance(route.get("from"), str) and isinstance(route.get("to"), str) and isinstance(route.get("types"), list)):
            fail("routes")
    if not all(isinstance(h.get("airports"), list) for h in snapshot["hubs"]):
        fail("hubs")
    if not all(isinstance(a, dict) and isinstance(a.get("icao"), str) for a in snapshot["airports"].values()):
        fail("airports")
