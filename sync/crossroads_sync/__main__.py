"""Write the public site snapshot.

    python -B -m crossroads_sync --fallback-preview --config ../site.config.json --output ../site/public/data/snapshot.json
    python -B -m crossroads_sync --preview --config ../site.config.json --output ../site/public/data/snapshot.json
    python -B -m crossroads_sync --sample --config ../site.config.json --output ../site/public/data/snapshot.json

Live mode reads VAMSYS_CLIENT_ID and VAMSYS_CLIENT_SECRET from the environment (VAMSYS_BASE_URL is
optional). Output is printed as counts only: no names, URLs, tokens or response bodies.

Live mode also reads CROSSROADS_OWNER_PILOTS (the founder's own identities) and
CROSSROADS_LEADERBOARD_OPT_IN (pilot IDs that asked to be listed), both comma-separated and both from
repository secrets. In GitHub Actions each token is masked first. Without the owner list, live
activity and statistics stay off the site (fail closed).

With --fallback-preview, live mode never fails the deploy because of vAMSYS. If vAMSYS errors, answers
with a payload our code does not read, or returns an airline that looks half-built, the sync retries
once (only for timeouts, connection errors, HTTP 429 and 5xx), then republishes the last good live
snapshot (if it is under ``last_good.max_age_h`` hours old), then the schedule preview, flagged with
``unavailable: ["vamsys"]``. A bug in our own code still fails the run.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from . import SCHEMA
from .snapshot import People, SnapshotInvalid, build_snapshot, pilot_id_pattern, timestamp, validate_snapshot

SAMPLE_RAW = Path(__file__).with_name("sample_raw.json")
PREVIEW_RAW = Path(__file__).with_name("preview_raw.json")
RETRY_DELAY_S = 30
LAST_GOOD_TIMEOUT_S = 15
LAST_GOOD_MAX_BYTES = 8 * 1024 * 1024


class IncompleteLive(Exception):
    """vAMSYS answered, but the airline looks half-built (no routes, missing fleets or bases)."""


def write_atomic(path: Path, document: dict[str, Any], *, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        payload = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    else:
        payload = json.dumps(document, ensure_ascii=False, indent=1, sort_keys=False) + "\n"
    handle, temp_name = tempfile.mkstemp(prefix=".snapshot-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, path)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def run_live(site: dict[str, Any], now: datetime) -> tuple[dict[str, Any], list[str]]:
    from vamsys.client import ClientConfig, VamsysClient
    from vamsys.official import BASE_URL

    from .fetch import fetch_raw
    from .snapshot import _leaderboard_settings

    env = dict(os.environ)
    env.setdefault("VAMSYS_BASE_URL", BASE_URL)
    client = VamsysClient(ClientConfig.from_env(env))
    page_size = int(env.get("CROSSROADS_PAGE_SIZE", "100"))
    window_days, _min_other_pilots, _max_rows = _leaderboard_settings(site)
    return fetch_raw(client, now=now, page_size=page_size, window_days=window_days)


def live_gap(snapshot: dict[str, Any], site: dict[str, Any], expected: dict[str, Any]) -> str | None:
    """Why a live snapshot looks half-built, or None. The thresholds come from the committed preview
    (``expected``, built with the same rules at the same moment), never from typed counts."""
    gate = site.get("live_gate") if isinstance(site.get("live_gate"), dict) else {}
    try:
        ratio = float(gate.get("route_ratio", 0.95))
    except (TypeError, ValueError):
        ratio = 0.95
    ratio = min(max(ratio, 0.0), 1.0)
    if not snapshot["routes"] or len(snapshot["routes"]) < int(ratio * len(expected["routes"])):
        return "routes"
    if not snapshot["fleet"] or len(snapshot["fleet"]) < len(expected["fleet"]):
        return "fleet"
    if not any(hub["airports"] for hub in snapshot["hubs"]):
        return "hubs"
    wanted = gate.get("base_airports")
    need = {a for a in wanted if isinstance(a, str)} if isinstance(wanted, list) else set()
    if need and not need <= {a for hub in snapshot["hubs"] for a in hub["airports"]}:
        return "bases"
    return None


def people_from_env(env: dict[str, str], site: dict[str, Any]) -> People:
    """The owner and opt-in lists from the environment (repository secrets in the deploy workflow). In
    GitHub Actions every token is masked before anything else is printed, as written and in upper and
    lower case, because vAMSYS may spell a username either way and a mask matches its exact text:
    masking the whole secret does not mask one token of it. Opt-in tokens that are not pilot IDs are
    discarded."""
    def tokens(name: str) -> list[str]:
        return [t.strip() for t in env.get(name, "").split(",") if t.strip()]

    owner, opt_in = tokens("CROSSROADS_OWNER_PILOTS"), tokens("CROSSROADS_LEADERBOARD_OPT_IN")
    if env.get("GITHUB_ACTIONS") == "true":
        masked: set[str] = set()
        for token in owner + opt_in:
            for form in (token, token.upper(), token.lower()):
                if form not in masked:
                    masked.add(form)
                    print(f"::add-mask::{form}", flush=True)
    owner, opt_in = [t.upper() for t in owner], [t.upper() for t in opt_in]
    pattern = pilot_id_pattern(site)
    return People(owner, [t for t in opt_in if pattern is not None and pattern.match(t)])


def live_attempt(site: dict[str, Any], now: datetime, expected: dict[str, Any], people: People | None = None) -> dict[str, Any]:
    people = people if people is not None else People()
    raw, unavailable = run_live(site, now)  # fetch_raw checks the payload shape before it returns
    snapshot = build_snapshot(raw, site, now=now, source="vamsys", unavailable=unavailable, people=people)
    problem = live_gap(snapshot, site, expected)
    if problem:
        raise IncompleteLive(problem)
    validate_snapshot(snapshot, site, people)
    return snapshot


def retryable(error: BaseException) -> bool:
    """A second try can help only with a timeout, a dropped connection, HTTP 429 or a 5xx. Decided by
    class and status code, never by message text."""
    from vamsys.client import ResponseError, TransportError

    if isinstance(error, TransportError):
        return True
    if isinstance(error, ResponseError):
        status = getattr(error, "status", None)
        return isinstance(status, int) and (status == 429 or 500 <= status <= 599)
    return False


def fetch_deployed(site: dict[str, Any]) -> dict[str, Any] | None:
    """The snapshot the site serves now (``last_good.url``), or None if it cannot be read."""
    settings = site.get("last_good") if isinstance(site.get("last_good"), dict) else {}
    url = settings.get("url")
    if not isinstance(url, str) or not url.startswith("https://"):
        return None
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "crossroads-site-sync", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(request, timeout=LAST_GOOD_TIMEOUT_S) as response:  # https only, checked above
            body = response.read(LAST_GOOD_MAX_BYTES + 1)
        if len(body) > LAST_GOOD_MAX_BYTES:
            return None
        document = json.loads(body.decode("utf-8"))
    except Exception:  # an unreachable or odd deployed file only means there is no last good snapshot
        return None
    return document if isinstance(document, dict) else None


def last_good(deployed: dict[str, Any] | None, site: dict[str, Any], now: datetime, people: People | None = None) -> dict[str, Any] | None:
    """The deployed snapshot, if it is fresh live data: same schema, ``source: "vamsys"``, generated
    within ``last_good.max_age_h`` hours and still valid. ``generated_at`` is kept, so the site's stale
    banner tells visitors how old it is, and a chain of reuses ages out to the preview."""
    if not deployed or deployed.get("schema") != SCHEMA or deployed.get("source") != "vamsys":
        return None
    settings = site.get("last_good") if isinstance(site.get("last_good"), dict) else {}
    max_age = settings.get("max_age_h", 6)
    if isinstance(max_age, bool) or not isinstance(max_age, (int, float)) or max_age <= 0:
        return None
    generated = timestamp(deployed.get("generated_at"))
    if generated is None:
        return None
    age = now - datetime.strptime(generated, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    if age < timedelta(0) or age > timedelta(hours=float(max_age)):
        return None
    reused = dict(deployed)
    if people is not None:
        reused["leaderboard"] = _reapply_opt_in(deployed.get("leaderboard"), people)
    try:
        validate_snapshot(reused, site, people)
    except SnapshotInvalid:
        return None
    return reused


def _reapply_opt_in(board: Any, people: People) -> Any:
    """Today's opt-in list on an older leaderboard: a pilot who asked to be removed is moved into the
    "others" line (or left out, while that line would cover fewer than two pilots)."""
    if not isinstance(board, dict) or not isinstance(board.get("rows"), list):
        return board
    keep = [r for r in board["rows"] if isinstance(r, dict) and str(r.get("pilot", "")).upper() in people.opt_in]
    gone = [r for r in board["rows"] if r not in keep and isinstance(r, dict)]
    others = board.get("others") if isinstance(board.get("others"), dict) else None
    if gone and others is None and len(gone) >= 2:
        others = {"pilots": 0, "flights": 0, "hours": 0.0}
    if gone and others is not None:
        others = {
            "pilots": int(others.get("pilots") or 0) + len(gone),
            "flights": int(others.get("flights") or 0) + sum(int(r.get("flights") or 0) for r in gone),
            "hours": round(float(others.get("hours") or 0) + sum(float(r.get("hours") or 0) for r in gone), 1),
        }
    return {**board, "rows": keep, "others": others}


def previous_fallback_since(deployed: dict[str, Any] | None) -> str | None:
    """When the current unbroken run of fallbacks started, from the deployed snapshot."""
    return timestamp(deployed.get("fallback_since")) if deployed else None


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="crossroads_sync")
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--sample", action="store_true", help="use bundled fictional test data, no network")
    mode.add_argument("--preview", action="store_true", help="use the schedule preview (preview_raw.json), no network")
    parser.add_argument("--fallback-preview", action="store_true",
                        help="in live mode, publish the last good live snapshot or the preview if vAMSYS fails or looks incomplete")
    args = parser.parse_args(argv)

    site = json.loads(args.config.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)
    published = "sample" if args.sample else "preview"
    if args.sample or args.preview:
        source_file, source = (SAMPLE_RAW, "sample") if args.sample else (PREVIEW_RAW, "preview")
        raw = json.loads(source_file.read_text(encoding="utf-8"))
        snapshot = build_snapshot(raw, site, now=now, source=source)
        validate_snapshot(snapshot)  # our own data: a failure here is a crash, not a fallback
    else:
        try:
            outcome = _live_or_fallback(site, now, args.fallback_preview)
        except Exception as crash:
            # A bug in our own code (TypeError, KeyError, ...): the run fails, nothing deploys and the
            # previous site stays up. Class name only, never the message or a traceback: in live mode a
            # message can echo payload values, such as a pilot's username, into the public run log.
            print(f"status=crash category={type(crash).__name__}", file=sys.stderr)
            return 3
        if outcome is None:
            return 2
        snapshot, published = outcome

    write_atomic(args.output, snapshot)

    # Crew Tools briefings (live weather, runway winds, fuel, approach cards) go in a separate file
    # next to the snapshot so the main snapshot stays small. Sample mode stays fully offline.
    crew_status = "skipped"
    if not args.sample:
        crew_status = write_crew(snapshot, args.output.with_name("crew.json"), now)

    print(
        "status=ok source={source} live={live} fleet={fleet} routes={routes} charters={charters} hubs={hubs} "
        "events={events} recent={recent} gates={gates} unavailable={unavailable}".format(
            source=published,
            live=len(snapshot["live"]),
            fleet=len(snapshot["fleet"]),
            routes=len(snapshot["routes"]),
            charters=len(snapshot.get("charters") or []),
            gates=("stats" if (snapshot.get("gates") or {}).get("stats") else "-") + ("leaderboard" if (snapshot.get("gates") or {}).get("leaderboard") else "-"),
            hubs=len(snapshot["hubs"]),
            events=len(snapshot["events"]),
            recent=len(snapshot["recent_flights"]),
            unavailable=",".join(snapshot["unavailable"]) or "none",
        )
        + f" crew={crew_status}"
    )
    return 0


def _live_or_fallback(site: dict[str, Any], now: datetime, fallback_preview: bool) -> tuple[dict[str, Any], str] | None:
    """Live mode: the live snapshot, or with ``fallback_preview`` the last good live snapshot or the
    preview, with what was published. None when vAMSYS failed and no fallback was asked for."""
    from vamsys.client import VamsysError

    from .fetch import PayloadShapeError

    # Only vAMSYS problems fall back. Anything else (TypeError, KeyError, ...) is a bug in our code and
    # propagates to main(), which fails the run.
    fallback_errors = (VamsysError, PayloadShapeError, IncompleteLive, SnapshotInvalid)
    people = people_from_env(dict(os.environ), site)  # masks every token before anything is printed
    if not people.owner:
        print("::warning::owner filter not configured; activity hidden", file=sys.stderr)
    preview_raw = json.loads(PREVIEW_RAW.read_text(encoding="utf-8"))
    expected = build_snapshot(preview_raw, site, now=now, source="preview")
    error: BaseException | None = None
    try:
        snapshot = live_attempt(site, now, expected, people)
    except fallback_errors as first:
        error = first
        if retryable(first):
            time.sleep(RETRY_DELAY_S)
            try:
                snapshot, error = live_attempt(site, now, expected, people), None
            except fallback_errors as second:
                error = second
    if error is None:
        return snapshot, "vamsys"
    # Class name only: messages may echo status details we do not want in CI logs.
    print(f"status=error category={type(error).__name__}", file=sys.stderr)
    if not fallback_preview:
        return None
    deployed = fetch_deployed(site)
    reused = last_good(deployed, site, now, people)
    if reused is not None:
        print("::warning::live vAMSYS sync unavailable; republishing the last good live snapshot", file=sys.stderr)
        snapshot, published = reused, "last_good"
    else:
        print("::warning::live vAMSYS sync unavailable; publishing the schedule preview", file=sys.stderr)
        snapshot, published = build_snapshot(preview_raw, site, now=now, source="preview", unavailable=["vamsys"]), "preview"
        validate_snapshot(snapshot)
    snapshot["fallback_since"] = previous_fallback_since(deployed) or _iso(now)
    return snapshot, published


def write_crew(snapshot: dict[str, Any], path: Path, now: datetime) -> str:
    from .crew import build_crew, fetch_weather

    weather = None
    status = "ok"
    if os.environ.get("CROSSROADS_NO_WEATHER") != "1":
        try:
            weather = fetch_weather(snapshot["airports"].keys())
        except Exception as error:  # network/API problems must never block a deploy
            print(f"warning: weather unavailable ({type(error).__name__})", file=sys.stderr)
            status = "no-weather"
    else:
        status = "no-weather"
    write_atomic(path, build_crew(snapshot, now=now, weather_raw=weather), compact=True)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
