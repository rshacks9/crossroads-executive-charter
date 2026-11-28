"""v2 snapshot rules that matter once live data flows: the charter board, the owner filter and the
statistics gates (C7), and the opt-in leaderboard. Every pilot ID, username and flight here is a
fictional test fixture."""

from __future__ import annotations

import copy
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from crossroads_sync.__main__ import main, people_from_env
from crossroads_sync.snapshot import People, SnapshotInvalid, build_snapshot, validate_snapshot

ROOT = Path(__file__).parents[1]
CONFIG = ROOT.parent / "site.config.json"
SITE = json.loads(CONFIG.read_text(encoding="utf-8"))
PREVIEW = json.loads((ROOT / "crossroads_sync" / "preview_raw.json").read_text(encoding="utf-8"))
NOW = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
OWNER = People(owner=["OWNER-A", "FOUNDER"], opt_in=["CRX0042"])


def iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def pirep(n: int, pilot: str | None, *, hours_ago: float = 5, seconds: int = 3600, booking: int | None = None) -> dict:
    item = {"id": 9000 + n, "status": "accepted", "departure_airport_id": 1, "arrival_airport_id": 2,
            "flight_length": seconds, "landing_time": iso(NOW - timedelta(hours=hours_ago)), "callsign": f"CRX{100 + n}",
            "flight_number": f"CX{100 + n}", "fleet_id": 1, "landing_rate": -180, "booking_id": booking}
    if pilot is not None:
        item["pilot"] = {"username": pilot, "rank": {"abbreviation": "FO"}}
    return item


def live_item(pilot: str | None, booking: int) -> dict:
    item = {"departureAirport": {"icao": "KTYQ"}, "arrivalAirport": {"icao": "KTEB"}, "bookingId": booking,
            "booking": {"callsign": f"CRX{booking}"}, "aircraft": {"code": "C25C"},
            "progress": {"latitude": 40.0, "longitude": -85.0}}
    if pilot is not None:
        item["pilot"] = {"username": pilot}
    return item


def raw_with(pireps=(), live=()) -> dict:
    raw = copy.deepcopy(PREVIEW)
    raw["pireps"] = list(pireps)
    raw["flight_map"] = {"data": list(live)}
    raw["stats_all_time"] = {"data": {"pireps": {"accepted": 40}, "flightTime": {"seconds": 144000}}}
    raw["stats_30_days"] = {"data": {"pireps": {"accepted": 9}}}
    return raw


def live(raw: dict, people: People | None = OWNER, site: dict | None = None) -> dict:
    return build_snapshot(raw, site or SITE, now=NOW, source="vamsys", people=people)


class CharterBoardTests(unittest.TestCase):
    def route(self, n: int, tags: list[str], *, start=None, end=None, remarks=None) -> dict:
        item = {"id": 50000 + n, "type": "scheduled", "departure_id": 1, "arrival_id": 2, "callsign": f"CRX{1000 + n}",
                "flight_number": f"CX{1000 + n}", "flight_distance": 400, "flight_length": "01:20:00",
                "fleet_ids": [PREVIEW["fleet"][0]["id"]], "tag": tags, "hidden": False}
        for key, value in (("start_date", start), ("end_date", end), ("remarks", remarks), ("internal_remarks", "staff only")):
            if value is not None:
                item[key] = value
        return item

    def snapshot(self, *routes: dict) -> dict:
        raw = copy.deepcopy(PREVIEW)
        raw["routes"] = list(routes)
        return build_snapshot(raw, SITE, now=NOW, source="preview")

    def test_board_rows_leave_routes_and_follow_the_window(self):
        snapshot = self.snapshot(
            self.route(1, ["charter-board"], start="2026-12-10", end="2026-12-13", remarks="<b>A college team</b>, 40 passengers"),
            self.route(2, ["Empty-Leg"], start="2026-12-11 09:00:00", end="2026-12-14"),
            self.route(3, ["charter-board"], start="2026-12-14 07:00:00", end="2026-12-20"),  # opens in 85 h
            self.route(4, ["charter-board"], start="2026-12-01", end="2026-12-09"),  # ended
            self.route(5, ["charter-board"], start="2026-12-08", end="2026-12-10"),  # date-only end: open to 23:59:59Z
            self.route(6, ["executive"], remarks="never copied for a route"),
        )
        self.assertEqual([r["callsign"] for r in snapshot["routes"]], ["CRX1006"])
        self.assertNotIn("remarks", snapshot["routes"][0])
        kinds = {c["callsign"]: c["kind"] for c in snapshot["charters"]}
        self.assertEqual(kinds, {"CRX1001": "charter", "CRX1002": "empty_leg", "CRX1005": "charter"})
        first = next(c for c in snapshot["charters"] if c["callsign"] == "CRX1001")
        self.assertEqual(first["remarks"], "A college team , 40 passengers")
        self.assertNotIn("staff only", json.dumps(snapshot))
        # Open charters come first, by closing time; then the ones about to open.
        self.assertEqual([c["callsign"] for c in snapshot["charters"]], ["CRX1005", "CRX1001", "CRX1002"])
        validate_snapshot(snapshot)

    def test_an_empty_leg_with_both_board_tags_is_an_empty_leg_whatever_their_order(self):
        # The board rows built for vAMSYS give every empty leg both tags, the charter tag first.
        snapshot = self.snapshot(
            self.route(1, ["executive", "charter-board", "rated-lcj"], start="2026-12-10", end="2026-12-13",
                       remarks="CHARTER BOARD (fictional): a racing team's engineers, 12 passengers (story only)."),
            self.route(2, ["executive", "charter-board", "empty-leg", "rated-lcj"], start="2026-12-10", end="2026-12-14",
                       remarks="EMPTY LEG (fictional): positions the aircraft for charter CRX1001. No passengers or cargo."),
            self.route(3, ["Empty-Leg", "Charter-Board"], start="2026-12-10", end="2026-12-14"),
        )
        kinds = {c["callsign"]: c["kind"] for c in snapshot["charters"]}
        self.assertEqual(kinds, {"CRX1001": "charter", "CRX1002": "empty_leg", "CRX1003": "empty_leg"})
        remarks = {c["callsign"]: c["remarks"] for c in snapshot["charters"]}
        # The remark's own label goes: the site writes "Fictional client:" before a charter's remark.
        self.assertEqual(remarks["CRX1001"], "a racing team's engineers, 12 passengers (story only).")
        self.assertEqual(remarks["CRX1002"], "positions the aircraft for charter CRX1001. No passengers or cargo.")
        self.assertIsNone(remarks["CRX1003"])
        self.assertNotIn("(fictional):", json.dumps(snapshot))
        validate_snapshot(snapshot)

    def test_a_hidden_fleet_leaves_route_types_too(self):
        raw = copy.deepcopy(PREVIEW)
        hidden = raw["fleet"][0]
        hidden["hide_in_phoenix"] = True
        self.assertTrue(any(hidden["id"] in r["fleet_ids"] for r in raw["routes"]), "the test hides a type that flies")
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview")
        self.assertNotIn(hidden["code"], [f["code"] for f in snapshot["fleet"]])
        self.assertFalse(any(hidden["code"] in r["types"] for r in snapshot["routes"]))

    def test_remarks_are_cut_to_200_characters_and_the_global_6000_follows_its_flag(self):
        glex_id = 99
        raw = copy.deepcopy(PREVIEW)
        raw["fleet"].append({"id": glex_id, "code": "GLEX", "name": "Bombardier Global 6000", "type": "pax"})
        board = self.route(1, ["charter-board"], start="2026-12-10", end="2026-12-12", remarks="word " * 80)
        board["fleet_ids"] = [PREVIEW["fleet"][0]["id"], glex_id]
        raw["routes"] = [board]
        off = build_snapshot(raw, SITE, now=NOW, source="preview")["charters"][0]
        self.assertLessEqual(len(off["remarks"]), 200)
        self.assertNotIn("GLEX", off["types"])
        on_site = {**SITE, "features": {**SITE["features"], "glex": True}}
        self.assertIn("GLEX", build_snapshot(raw, on_site, now=NOW, source="preview")["charters"][0]["types"])

    def test_a_route_also_listed_as_a_charter_is_invalid(self):
        snapshot = self.snapshot(self.route(1, ["charter-board"], start="2026-12-10", end="2026-12-12"), self.route(2, ["executive"]))
        twin = {**snapshot, "routes": snapshot["routes"] + [{**snapshot["routes"][0], **{k: snapshot["charters"][0][k] for k in ("callsign", "from", "to")}}]}
        with self.assertRaises(SnapshotInvalid):
            validate_snapshot(twin)


class OwnerFilterTests(unittest.TestCase):
    def test_owner_flights_leave_the_live_board_and_the_latest_flights_unless_flown_by_automation(self):
        site = {**SITE, "automation_flights": [{"booking_id": 777001}]}
        raw = raw_with(
            pireps=[pirep(1, "founder"), pirep(2, "founder", booking=777001), pirep(3, "pilot-a")],
            live=[live_item("founder", 1), live_item("FOUNDER", 777001), live_item("pilot-b", 3)],
        )
        snapshot = live(raw, site=site)
        self.assertEqual([(f["callsign"], f["automation"]) for f in snapshot["live"]], [("CRX777001", True), ("CRX3", False)])
        self.assertEqual(sorted(r["callsign"] for r in snapshot["recent_flights"]), ["CRX102", "CRX103"])
        self.assertTrue(next(r for r in snapshot["recent_flights"] if r["callsign"] == "CRX102")["automation"])

    def test_items_without_a_pilot_identity_are_kept_only_when_flown_by_automation(self):
        site = {**SITE, "automation_flights": [{"booking_id": 777002}]}
        raw = raw_with(pireps=[pirep(1, None), pirep(2, None, booking=777002)], live=[live_item(None, 5), live_item(None, 777002)])
        snapshot = live(raw, site=site)
        self.assertEqual([f["automation"] for f in snapshot["live"]], [True])
        self.assertEqual([r["callsign"] for r in snapshot["recent_flights"]], ["CRX102"])
        self.assertIn("live_pilots", snapshot["unavailable"])
        self.assertIn("pirep_pilots", snapshot["unavailable"])

    def test_without_the_owner_list_live_mode_fails_closed(self):
        raw = raw_with(pireps=[pirep(n, f"pilot-{n}") for n in range(1, 6)], live=[live_item("pilot-x", 9)])
        snapshot = live(raw, people=People())
        self.assertEqual((snapshot["live"], snapshot["recent_flights"]), ([], []))
        self.assertEqual(snapshot["gates"], {"stats": False, "leaderboard": False})
        self.assertEqual(snapshot["stats"], {"all_time": None, "last_30_days": None})
        self.assertIsNone(snapshot["leaderboard"])

    def test_preview_and_sample_data_are_never_filtered_and_keep_both_gates_closed(self):
        raw = raw_with(pireps=[pirep(1, "pilot-a")])
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview", people=OWNER)
        self.assertEqual(snapshot["gates"], {"stats": False, "leaderboard": False})
        self.assertEqual(len(snapshot["recent_flights"]), 1)

    def test_the_owner_identities_never_reach_the_snapshot(self):
        raw = raw_with(pireps=[pirep(1, "founder"), pirep(2, "owner-a")], live=[live_item("FOUNDER", 4)])
        snapshot = live(raw)
        published = json.dumps(snapshot).upper()
        for token in OWNER.owner:
            self.assertNotIn(token, published)
        validate_snapshot(snapshot, SITE, OWNER)
        with self.assertRaises(SnapshotInvalid):
            validate_snapshot({**snapshot, "events": [{"name": "Fly with FOUNDER"}]}, SITE, OWNER)


class GateTests(unittest.TestCase):
    def gates(self, owner: int, others: list[str], *, extra=()) -> dict:
        pireps = [pirep(n, "founder") for n in range(owner)] + [pirep(100 + n, p) for n, p in enumerate(others)] + list(extra)
        return live(raw_with(pireps=pireps))

    def test_statistics_need_other_pilots_to_outnumber_the_owner(self):
        self.assertEqual(self.gates(5, ["a", "b", "c", "a"])["gates"], {"stats": False, "leaderboard": False})
        both = self.gates(3, ["a", "b", "c", "a"])
        self.assertEqual(both["gates"], {"stats": True, "leaderboard": True})
        self.assertEqual(both["activity"], {"flights_30d": 7, "hours_30d": 7.0})
        self.assertIsNotNone(both["stats"]["all_time"])
        self.assertEqual(self.gates(1, ["a", "b", "a", "b"])["gates"], {"stats": True, "leaderboard": False})

    def test_pireps_without_a_pilot_identity_count_as_the_owner_and_old_ones_do_not_count(self):
        blind = [pirep(200 + n, None) for n in range(3)]
        self.assertEqual(self.gates(1, ["a", "b", "c"], extra=blind)["gates"]["stats"], False)
        old = [pirep(300 + n, "founder", hours_ago=24 * 40) for n in range(5)]
        self.assertEqual(self.gates(1, ["a", "b", "c"], extra=old)["gates"], {"stats": True, "leaderboard": True})

    def test_an_incomplete_pirep_window_keeps_both_gates_closed(self):
        pireps = [pirep(n, "founder") for n in range(1)] + [pirep(100 + n, p) for n, p in enumerate(["a", "b", "c", "a"])]
        partial = build_snapshot(raw_with(pireps=pireps), SITE, now=NOW, source="vamsys", people=OWNER, unavailable=["pireps_window"])
        self.assertEqual(partial["gates"], {"stats": False, "leaderboard": False})
        self.assertIsNone(partial["leaderboard"])
        self.assertEqual(partial["stats"], {"all_time": None, "last_30_days": None})
        self.assertIn("pireps_window", partial["unavailable"])

    def test_closed_gates_hide_statistics_and_activity(self):
        closed = self.gates(5, ["a"])
        self.assertEqual(closed["stats"], {"all_time": None, "last_30_days": None})
        self.assertEqual(closed["activity"], {"flights_30d": None, "hours_30d": None})


class LeaderboardTests(unittest.TestCase):
    def board(self, others: list[str], *, opt_in=("CRX0042",), owner_flights=0, site=None) -> dict | None:
        people = People(owner=["FOUNDER"], opt_in=opt_in)
        pireps = [pirep(n, "founder") for n in range(owner_flights)] + [pirep(100 + n, p, seconds=1800 * (1 + n % 3)) for n, p in enumerate(others)]
        return live(raw_with(pireps=pireps), people=people, site=site)["leaderboard"]

    def test_rows_are_opted_in_pilot_ids_only_ranked_by_flights_then_hours(self):
        board = self.board(["CRX0042", "CRX0042", "CRX0077", "jsmith", "CRX0042", "CRX0099"])
        self.assertEqual([r["pilot"] for r in board["rows"]], ["CRX0042"])
        self.assertEqual(board["rows"][0], {"pilot": "CRX0042", "rank": "FO", "flights": 3, "hours": 2.5})
        self.assertEqual(board["others"], {"pilots": 3, "flights": 3, "hours": 3.5})
        self.assertEqual(board["window_days"], 30)

    def test_a_username_on_the_opt_in_list_is_never_published(self):
        board = self.board(["jsmith", "jsmith", "CRX0077", "CRX0099"], opt_in=("JSMITH",))
        self.assertEqual(board["rows"], [])
        self.assertNotIn("JSMITH", json.dumps(board).upper())

    def test_one_anonymous_pilot_is_left_out_entirely(self):
        board = self.board(["CRX0042", "CRX0042", "CRX0043", "CRX0043", "CRX0077"], opt_in=("CRX0042", "CRX0043"))
        # Equal flights: more hours first.
        self.assertEqual([r["pilot"] for r in board["rows"]], ["CRX0043", "CRX0042"])
        self.assertIsNone(board["others"])

    def test_no_leaderboard_while_the_gate_is_closed_or_the_pattern_is_not_anchored(self):
        self.assertIsNone(self.board(["CRX0042", "CRX0077"]))
        loose = {**SITE, "leaderboard": {**SITE.get("leaderboard", {}), "pilot_id_pattern": "CRX[0-9]+"}}
        board = self.board(["CRX0042", "CRX0077", "CRX0099"], site=loose)
        self.assertEqual(board["rows"], [])

    def test_a_leaderboard_with_a_closed_gate_or_an_unlisted_row_is_invalid(self):
        snapshot = live(raw_with(pireps=[pirep(n, p) for n, p in enumerate(["CRX0042", "CRX0077", "CRX0099"])]), people=OWNER)
        self.assertTrue(snapshot["gates"]["leaderboard"])
        validate_snapshot(snapshot, SITE, OWNER)
        for bad in ({**snapshot, "gates": {"stats": True, "leaderboard": False}},
                    {**snapshot, "leaderboard": {**snapshot["leaderboard"], "rows": [{"pilot": "CRX0077", "rank": None, "flights": 1, "hours": 1.0}]}},
                    {**snapshot, "leaderboard": {**snapshot["leaderboard"], "rows": [{"pilot": "jsmith", "rank": None, "flights": 1, "hours": 1.0}]}}):
            with self.assertRaises(SnapshotInvalid):
                validate_snapshot(bad, SITE, OWNER)


class IdentityTokenTests(unittest.TestCase):
    def run_live_cli(self, env_extra: dict) -> tuple[int, str, str, dict]:
        raw = raw_with(pireps=[pirep(1, "crx0042"), pirep(2, "founder")], live=[live_item("founder", 6)])
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "snapshot.json"
            env = {k: v for k, v in os.environ.items() if not k.startswith(("VAMSYS_", "CROSSROADS_", "GITHUB_"))}
            env.update({"VAMSYS_CLIENT_SECRET": "s3cret-value", "CROSSROADS_NO_WEATHER": "1", **env_extra})
            stdout, stderr = io.StringIO(), io.StringIO()
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch("crossroads_sync.__main__.run_live", return_value=(raw, [])), \
                    mock.patch("crossroads_sync.__main__.live_gap", return_value=None), \
                    redirect_stdout(stdout), redirect_stderr(stderr):
                code = main(["--fallback-preview", "--config", str(CONFIG), "--output", str(out)])
            return code, stdout.getvalue(), stderr.getvalue(), json.loads(out.read_text(encoding="utf-8"))

    def test_no_identity_token_is_printed_and_each_is_masked_in_actions(self):
        tokens = {"CROSSROADS_OWNER_PILOTS": "Owner-A, founder", "CROSSROADS_LEADERBOARD_OPT_IN": "CRX0042,jsmith"}
        for actions in (False, True):
            with self.subTest(actions=actions):
                code, stdout, stderr, document = self.run_live_cli({**tokens, **({"GITHUB_ACTIONS": "true"} if actions else {})})
                self.assertEqual(code, 0)
                self.assertEqual(document["source"], "vamsys")
                masks = [line for line in stdout.splitlines() if line.startswith("::add-mask::")]
                # Each token as written and in upper and lower case: a mask matches its exact text.
                forms = ("Owner-A", "OWNER-A", "owner-a", "founder", "FOUNDER", "CRX0042", "crx0042", "jsmith", "JSMITH")
                self.assertEqual(sorted(masks), sorted(f"::add-mask::{t}" for t in forms) if actions else [])
                rest = "\n".join(line for line in (stdout + stderr).splitlines() if not line.startswith("::add-mask::")).upper()
                for token in ("OWNER-A", "FOUNDER", "CRX0042", "JSMITH"):
                    self.assertNotIn(token, rest)
                self.assertNotIn("FOUNDER", json.dumps(document).upper())

    def test_without_the_owner_list_the_run_warns_and_publishes_no_activity(self):
        code, _stdout, stderr, document = self.run_live_cli({})
        self.assertEqual(code, 0)
        self.assertIn("::warning::owner filter not configured; activity hidden", stderr)
        self.assertEqual((document["live"], document["recent_flights"]), ([], []))
        self.assertEqual(document["gates"], {"stats": False, "leaderboard": False})

    def test_opt_in_tokens_that_are_not_pilot_ids_are_discarded(self):
        people = people_from_env({"CROSSROADS_OWNER_PILOTS": " owner-a ,", "CROSSROADS_LEADERBOARD_OPT_IN": "crx0042, jsmith,,"}, SITE)
        self.assertEqual((people.owner, people.opt_in), ({"OWNER-A"}, {"CRX0042"}))


if __name__ == "__main__":
    unittest.main()
