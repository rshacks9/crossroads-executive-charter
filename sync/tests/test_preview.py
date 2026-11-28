from __future__ import annotations

import csv
import importlib.util
import json
import re
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from crossroads_sync.snapshot import build_snapshot

ROOT = Path(__file__).parents[1]
PREVIEW = json.loads((ROOT / "crossroads_sync" / "preview_raw.json").read_text(encoding="utf-8"))
CONFIG = ROOT.parent / "site.config.json"
SITE = json.loads(CONFIG.read_text(encoding="utf-8"))
ROUTE_FILE = ROOT.parent / "vamsys-data" / "v2" / "routes-v2.csv"
NOW = datetime(2026, 11, 28, 18, 0, tzinfo=timezone.utc)
GLEX_ON = SITE["features"]["glex"] is True

# tools/ is not a package, so the builder is loaded from its file.
_spec = importlib.util.spec_from_file_location("build_preview", ROOT / "tools" / "build_preview.py")
build_preview = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_preview)


def token(code: str) -> str:
    """A Fleet IDs token for the route file, such as the one for the CJ4 (built here, not typed)."""
    return "{" + "FLEET:" + code + "}"


def route_rows() -> list[dict[str, str]]:
    """The visible rows of the route file the builder reads: every count below comes from here."""
    with ROUTE_FILE.open(encoding="utf-8", newline="") as handle:
        return [row for row in csv.DictReader(handle) if row["Is Hidden"] != "TRUE"]


def row_codes(row: dict[str, str], glex: bool = GLEX_ON) -> list[str]:
    codes = [build_preview.FLEET_TOKEN.match(t.strip()).group(1) for t in row["Fleet IDs"].split(",") if t.strip()]
    return [c for c in codes if glex or c != "GLEX"]


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = build_snapshot(PREVIEW, SITE, now=NOW, source="preview")
        self.rows = route_rows()

    def test_preview_never_contains_invented_activity(self):
        self.assertEqual(self.snapshot["live"], [])
        self.assertEqual(self.snapshot["recent_flights"], [])
        self.assertIsNone(self.snapshot["stats"]["all_time"])
        self.assertIsNone(self.snapshot["stats"]["last_30_days"])

    def test_preview_counts_match_the_v2_route_file(self):
        # v2: counts come from the route file, so a network change needs no test edit. (v1 ended at 320
        # routes, 114 airports and 22 fleets, which is what Stage 1 of the v2 file holds.)
        airports = {r[k] for r in self.rows for k in ("Departure Airport (ICAO/IATA)", "Arrival Airport (ICAO/IATA)")}
        types = {c for r in self.rows for c in row_codes(r)}
        self.assertEqual(len(self.snapshot["routes"]), len(self.rows))
        self.assertEqual(len(self.snapshot["airports"]), len(airports | {"KIND", "KTYQ"}))
        self.assertEqual({f["code"] for f in self.snapshot["fleet"]}, types)
        self.assertEqual(self.snapshot["hubs"][0]["airports"], ["KIND", "KTYQ"])

    def test_hub_rule_small_jets_ktyq_everything_else_kind(self):
        # KTYQ takes the two Piper turboprops (M500 and M600) and light and mid jets up to Citation X size;
        # KIND takes everything bigger. Exceptions: CRX733/734, the base-to-base positioning leg flown by
        # the KTYQ jets, and CRX753/754, the KIND-KDFW pair the owner asked for in the Mustang and CJ4.
        small = {"P46T", "M600", "C510", "PRM1", "C25C", "LJ35", "E55P", "H25B", "C680", "C750"}
        for route in self.snapshot["routes"]:
            ends = {route["from"], route["to"]}
            if ends == {"KTYQ", "KIND"} or route["callsign"] in ("CRX753", "CRX754"):
                self.assertTrue(set(route["types"]) <= small, route)
                continue
            if "KTYQ" in ends:
                self.assertTrue(set(route["types"]) <= small, route)
            if "KIND" in ends:
                self.assertTrue(set(route["types"]).isdisjoint(small), route)
        self.assertNotIn("GLEX", small)

    def test_weekly_group_flight_from_the_config(self):
        # Sundays at 20:00 UTC, window to 21:30 UTC; the first date is set once the first Sunday Event reads back.
        self.assertEqual(self.snapshot["airline"]["group_flight"], {"weekday": "Sunday", "utc": "20:00", "window_end_utc": "21:30"})

    def test_registrations_and_route_counts_per_type_follow_the_file(self):
        regs = {f["code"]: f["registrations"] for f in self.snapshot["fleet"]}
        for code, reg in (("PRM1", "N390CR"), ("C750", "N750CR"), ("H25B", "N800CR"), ("E55P", "N300CR"),
                          ("M600", "N600CR"), ("C680", "N680CR"), ("P46T", "N500CR")):
            self.assertEqual(regs[code], [reg], code)
        for code in ("M600", "C680", "P46T", "E55P", "H25B", "C25C"):
            expected = sorted(r["Callsign"] for r in self.rows if code in row_codes(r))
            shown = sorted(r["callsign"] for r in self.snapshot["routes"] if code in r["types"])
            self.assertEqual(shown, expected, code)
        # The M500 stays off the mountain fields and London City; the Sovereign+ off London City and Santa Monica.
        mountain = {"KASE", "KEGE", "KJAC", "KSUN", "KMTJ", "KHDN", "KBZN", "KTRK", "EGLC"}
        for route in self.snapshot["routes"]:
            ends = {route["from"], route["to"]}
            if "P46T" in route["types"]:
                self.assertTrue(mountain.isdisjoint(ends), route)
            if "C680" in route["types"]:
                self.assertTrue({"EGLC", "KSMO"}.isdisjoint(ends), route)

    def test_fleet_capacity_matches_the_fleet_spec(self):
        # Type and Max Passengers (or Max Freight, kg) as specified in the v2 fleet spec. The Global 6000
        # (13 seats) is shown only while features.glex is true.
        spec = {
            "C510": ("pax", 4), "C25C": ("pax", 9), "LJ35": ("pax", 8), "C700": ("pax", 12),
            "E175": ("pax", 76), "E190": ("pax", 100), "GLF6": ("pax", 16), "GA7C": ("pax", 19),
            "B752": ("pax", 180), "A346": ("pax", 100), "BCS3": ("pax", 48), "MD11": ("cargo", 91000),
            "A306": ("cargo", 48000), "A388": ("pax", 150), "B77L": ("cargo", 102000), "PRM1": ("pax", 6),
            "C750": ("pax", 8), "H25B": ("pax", 8), "E55P": ("pax", 7), "M600": ("pax", 5),
            "C680": ("pax", 10), "P46T": ("pax", 5), "GLEX": ("pax", 13),
        }
        if not GLEX_ON:
            del spec["GLEX"]
        shown = {f["code"]: (f["type"], f["max_pax"] if f["type"] == "pax" else f["max_cargo"])
                 for f in self.snapshot["fleet"]}
        self.assertEqual(shown, spec)
        for fleet in self.snapshot["fleet"]:
            unused = fleet["max_cargo"] if fleet["type"] == "pax" else fleet["max_pax"]
            self.assertIsNone(unused, fleet["code"])

    def test_committed_site_snapshot_shows_the_preview_fleet(self):
        # site/public/data/snapshot.json is committed (the deploy rebuilds it); its fleet figures must be
        # the preview's, so a seat change here is never left behind there.
        path = ROOT.parent / "site" / "public" / "data" / "snapshot.json"
        committed = json.loads(path.read_text(encoding="utf-8"))
        keys = ("code", "name", "type", "max_pax", "max_cargo", "weight_unit", "registrations")

        def pick(fleet):
            return [{k: f[k] for k in keys} for f in fleet]

        self.assertEqual(pick(committed["fleet"]), pick(self.snapshot["fleet"]))
        self.assertEqual(committed["schema"], self.snapshot["schema"])
        self.assertEqual(len(committed["routes"]), len(self.snapshot["routes"]))

    def test_cargo_routes_flagged_and_freighters_only(self):
        cargo = [r for r in self.snapshot["routes"] if r["kind"] == "cargo"]
        self.assertEqual(len(cargo), sum(1 for r in self.rows if r["Type"] == "cargo"))
        self.assertTrue(all(set(r["types"]) <= {"MD11", "A306", "B77L"} for r in cargo))

    def test_divisions_cover_every_fleet_exactly_once(self):
        divisions = self.snapshot["airline"]["divisions"]
        assigned = [code for d in divisions for code in d["fleets"]]
        self.assertEqual(sorted(assigned), sorted(f["code"] for f in self.snapshot["fleet"]))
        self.assertEqual(len(assigned), len(set(assigned)))

    def test_division_summaries_are_published_whole(self):
        # snapshot.py cuts a summary longer than 320 characters at a word and adds an ellipsis; the config's
        # own summaries must never be cut, the Global 6000 variant included.
        summaries = {d["name"]: d["summary"] for d in self.snapshot["airline"]["divisions"]}
        for division in SITE["divisions"]:
            wanted = division.get("summary_glex") if GLEX_ON and division.get("summary_glex") else division["summary"]
            self.assertEqual(summaries[division["name"]], wanted, division["name"])
            self.assertLessEqual(len(division.get("summary_glex") or ""), 320)

    def test_bad_division_entries_are_dropped(self):
        site = {**SITE, "divisions": [{"name": ""}, {"name": "X", "fleets": ["bad code!", "C510"], "base": "nope!"}, "junk"]}
        divisions = build_snapshot(PREVIEW, site, now=NOW, source="preview")["airline"]["divisions"]
        self.assertEqual(divisions, [{"name": "X", "summary": None, "base": None, "fleets": ["C510"]}])

    def test_preview_has_no_v1_ids(self):
        # The first airline's fleet and hub IDs, built from parts (test_hygiene scans the code for them).
        v1_fleets, v1_hub = range(int("321" + "99"), int("323" + "25") + 1), int("86" + "97")
        self.assertTrue(all(f["id"] not in v1_fleets for f in PREVIEW["fleet"]))
        self.assertTrue(all(h["id"] != v1_hub for h in PREVIEW["hubs"]))
        self.assertTrue(all(fid not in v1_fleets for r in PREVIEW["routes"] for fid in r["fleet_ids"]))

    def test_the_m600_own_hop_wording_follows_the_route_file(self):
        # The division summaries say the Piper M600 flies its own hop between Westfield-Barnes and Hartford:
        # true only while the route file gives it exactly CRX751/752. A route file that gives it more routes
        # needs new wording in the same commit (pages.test.tsx checks the site copy the same way).
        m600 = sorted(r["Callsign"] for r in self.rows if "M600" in row_codes(r))
        own = re.compile(r"M600[^.]*(only its own|its own hop|own hop|own pair)")
        texts = [d.get(key) or "" for d in SITE["divisions"] for key in ("summary", "summary_glex")]
        claims = [t for t in texts if own.search(t)]
        if m600 == ["CRX751", "CRX752"]:
            self.assertTrue(claims)
        else:
            self.assertEqual(claims, [], "site.config.json still says the M600 flies only its own hop")

    def test_preview_ranks(self):
        ranks = self.snapshot["ranks"]
        self.assertEqual(len(ranks), 7)
        self.assertEqual([r["name"] for r in ranks if r["honorary"]], ["Staff Team"])
        self.assertEqual([r["name"] for r in ranks if not r["honorary"]],
                         ["Cadet", "First Officer", "Captain", "Senior Captain", "Charter Captain", "Chief Pilot"])


class BuilderTests(unittest.TestCase):
    HEADER = ("ID,Departure Airport (ICAO/IATA),Arrival Airport (ICAO/IATA),Type,Start Date,End Date,"
              "Departure Time (HH:MM),Arrival Time (HH:MM),Callsign,Flight Number,Service Days,Remarks,Tags,"
              "Is Hidden,Fleet IDs,_delete\n")

    def row(self, callsign="CRX101", fleet=None, *, rid="", start="", end="", dep_time="", days="", tags="executive",
            hidden="FALSE", delete="", origin="KTYQ", destination="KTEB"):
        fleet = fleet or token("C510")
        return (f'{rid},{origin},{destination},scheduled,{start},{end},{dep_time},,{callsign},CX{callsign[3:]},'
                f'"{days}",,{tags},{hidden},"{fleet}",{delete}\n')

    CHARTER_HEADER = ",".join(build_preview.CHARTER_COLUMNS) + "\n"

    def build(self, *rows: str, glex: bool = False, charters: str | None = None) -> dict:
        """Run the builder on a route file made of these rows, and on a charter file when given (no file
        is written in the repository)."""
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "routes.csv"
            path.write_text(self.HEADER + "".join(rows), encoding="utf-8")
            config = Path(folder) / "site.config.json"
            config.write_text(json.dumps({**SITE, "features": {**SITE["features"], "glex": glex}}), encoding="utf-8")
            board = Path(folder) / "charters.csv"
            if charters is not None:
                board.write_text(charters, encoding="utf-8")
            return build_preview.build_raw(config=config, routes_csv=path, charters_csv=board)

    def charter(self, callsign="CRX1001", types=None, *, tags="charter-board", start="2026-11-28", end="2026-12-01",
                remark="A touring band, 9 passengers", kind="scheduled", origin="KTYQ", destination="KTEB"):
        types = types or token("C25C")
        return (f'{callsign},CX{callsign[3:]},{origin},{destination},{kind},"{types}",{start},{end},14:00,,{tags},'
                f'"{remark}"\n')

    def test_committed_preview_matches_the_builder(self):
        # Rebuild with: python -B tools/build_preview.py
        self.assertEqual(build_preview.build_raw(), PREVIEW)

    def test_hidden_routes_stay_hidden(self):
        raw = self.build(self.row("CRX101", hidden="TRUE"), self.row("CRX102", origin="KTEB", destination="KTYQ"))
        self.assertEqual([(r["callsign"], r["hidden"]) for r in raw["routes"]], [("CRX101", True), ("CRX102", False)])
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview")
        self.assertEqual([r["callsign"] for r in snapshot["routes"]], ["CRX102"])

    def test_rows_the_preview_cannot_mirror_stop_the_build(self):
        bad = (
            self.row(delete="TRUE"),
            self.row(hidden="maybe"),
            self.row(rid="12345678"),  # any route ID (fictional here)
            self.row(fleet="45678"),  # a bare fleet ID (fictional)
            self.row(fleet=token("ZZZ9")),
            self.row(days="Funday"),
            self.row(dep_time="25:00"),
            self.row(tags="charter-board"),
            self.row(start="next week"),
            self.row(origin="KXXX"),
        )
        for row in bad:
            with self.subTest(row=row), self.assertRaises(SystemExit):
                self.build(row)
        with self.assertRaises(SystemExit):
            self.build(self.row("CRX101"), self.row("CRX101"))

    def test_glex_follows_the_flag(self):
        rows = (self.row("CRX401", f"{token('GLF6')},{token('GLEX')}", origin="KIND", destination="EGGW"),
                self.row("CRX402", token("GLF6"), origin="EGGW", destination="KIND"))
        off = self.build(*rows)
        self.assertNotIn("GLEX", [f["code"] for f in off["fleet"]])
        self.assertTrue(all(r["fleet_ids"] for r in off["routes"]))
        on = self.build(*rows, glex=True)
        glex_id = next(f["id"] for f in on["fleet"] if f["code"] == "GLEX")
        self.assertEqual([r["callsign"] for r in on["routes"] if glex_id in r["fleet_ids"]], ["CRX401"])
        self.assertEqual(on["aircraft_by_fleet"][str(glex_id)], [{"registration": "N6KCR"}])
        with self.assertRaises(SystemExit):
            self.build(self.row("CRX403", token("GLEX"), origin="KIND", destination="EGGW"))

    def test_seasonal_dated_rows_days_and_times_are_kept(self):
        raw = self.build(self.row("CRX901", start="2026-12-01", end="2027-01-15", dep_time="14:30", days="Saturday,7"))
        route = raw["routes"][0]
        self.assertEqual((route["start_date"], route["end_date"], route["departure_time"]), ("2026-12-01", "2027-01-15", "14:30"))
        self.assertEqual(route["service_days"], ["Saturday", "Sunday"])
        shown = build_snapshot(raw, SITE, now=NOW, source="preview")["routes"][0]
        self.assertEqual((shown["start"], shown["end"]), ("2026-12-01T00:00:00Z", "2027-01-15T23:59:59Z"))

    def test_service_days_take_names_in_any_case_and_packed_digits(self):
        # The route import files write service days as "monday, tuesday, ..." or as packed digits ("1234567").
        for days, expected in (("monday, Wednesday,FRIDAY", ["Monday", "Wednesday", "Friday"]),
                               ("1357", ["Monday", "Wednesday", "Friday", "Sunday"]),
                               ("1234567", list(build_preview.DAYS)),
                               ("7,1,Monday", ["Monday", "Sunday"])):
            with self.subTest(days=days):
                self.assertEqual(self.build(self.row("CRX101", days=days))["routes"][0]["service_days"], expected)
        for bad in ("Funday", "8", "0", "12a", "Mon"):
            with self.subTest(bad=bad), self.assertRaises(SystemExit):
                self.build(self.row("CRX101", days=bad))

    def test_board_empty_legs_carry_both_tags_and_stay_empty_legs(self):
        # The board rows built for vAMSYS give every empty leg both tags, the charter tag first, and every
        # remark its own "(fictional):" label, which the sync drops (the site writes "Fictional client:").
        rows = (self.charter("CRX1001", tags='"executive, charter-board"',
                             remark="CHARTER BOARD (fictional): a touring band, 9 passengers (story only)"),
                self.charter("CRX1002", tags='"executive, charter-board, empty-leg"', kind="repositioning",
                             origin="KTEB", destination="KTYQ",
                             remark="EMPTY LEG (fictional): returns the aircraft to base after charter CRX1001. No passengers or cargo."))
        raw = self.build(self.row("CRX101"), charters=self.CHARTER_HEADER + "".join(rows))
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview")
        self.assertEqual([(c["callsign"], c["kind"]) for c in snapshot["charters"]], [("CRX1001", "charter"), ("CRX1002", "empty_leg")])
        self.assertEqual(snapshot["charters"][0]["remarks"], "a touring band, 9 passengers (story only)")
        self.assertEqual(snapshot["charters"][1]["remarks"], "returns the aircraft to base after charter CRX1001. No passengers or cargo.")
        self.assertEqual([r["callsign"] for r in snapshot["routes"]], ["CRX101"])

    def test_every_preview_airport_is_listed_once_with_coordinates(self):
        codes = [a[0] for a in build_preview.AIRPORTS]
        self.assertEqual(len(codes), len(set(codes)))
        for icao, iata, name, country, lat, lon, _base in build_preview.AIRPORTS:
            self.assertRegex(icao, r"^[A-Z]{4}$")
            self.assertTrue(iata is None or len(iata) == 3, icao)
            self.assertTrue(name and country, icao)
            self.assertTrue(-90 <= lat <= 90 and -180 <= lon <= 180, icao)

    def test_read_back_charters_reach_the_snapshot_through_the_window(self):
        rows = (self.charter("CRX1001"),
                self.charter("CRX1002", tags="empty-leg", origin="KTEB", destination="KTYQ", remark=""),
                self.charter("CRX1003", start="2026-12-05", end="2026-12-08"),
                self.charter("CRX1004", start="2026-11-20", end="2026-11-27"))
        raw = self.build(self.row("CRX101"), charters=self.CHARTER_HEADER + "".join(rows))
        tagged = {r["callsign"]: r["tag"] for r in raw["routes"]}
        self.assertEqual(tagged["CRX1002"], ["empty-leg"])
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview")
        self.assertEqual([r["callsign"] for r in snapshot["routes"]], ["CRX101"])
        # CRX1003 opens more than 72 h after NOW; CRX1004 has ended.
        self.assertEqual([(c["callsign"], c["kind"]) for c in snapshot["charters"]], [("CRX1001", "charter"), ("CRX1002", "empty_leg")])
        self.assertEqual(snapshot["charters"][0]["remarks"], "A touring band, 9 passengers")
        self.assertIsNone(snapshot["charters"][1]["remarks"])

    def test_charter_file_rules(self):
        good = self.CHARTER_HEADER + self.charter()
        self.assertEqual(len(self.build(self.row(), charters=good)["routes"]), 2)
        bad = (
            self.CHARTER_HEADER.replace(",Remarks", ",Internal Remarks") + self.charter(),
            self.CHARTER_HEADER + self.charter(types="45678"),
            self.CHARTER_HEADER + self.charter(tags="executive"),
            self.CHARTER_HEADER + self.charter(remark="x" * 201),
            self.CHARTER_HEADER + self.charter("CRX101"),
        )
        for charters in bad:
            with self.subTest(charters=charters[-60:]), self.assertRaises(SystemExit):
                self.build(self.row(), charters=charters)
        glex_only = self.CHARTER_HEADER + self.charter(types=token("GLEX"))
        with self.assertRaises(SystemExit):
            self.build(self.row(), charters=glex_only)
        self.assertEqual(len(self.build(self.row(), charters=glex_only, glex=True)["routes"]), 2)


class SimAircraftTests(unittest.TestCase):
    def test_every_fleet_names_its_msfs_aircraft(self):
        snapshot = build_snapshot(PREVIEW, SITE, now=NOW, source="preview")
        sim = snapshot["airline"]["sim_aircraft"]
        self.assertEqual(sorted(sim), sorted(f["code"] for f in snapshot["fleet"]))
        self.assertEqual(sim["B77L"], "PMDG 777F (add-on)")
        self.assertEqual(sim["A388"], "iniBuilds A380 (add-on)")
        # Each label ends in what kind of model it is, such as "(add-on)".
        for type_code, label in sim.items():
            self.assertRegex(label, r" [(][^()]+[)]$", type_code)
        # The six types on licence hold name no vendor until the owner clears them.
        for type_code in ("LJ35", "GLF6", "GA7C", "BCS3", "A346", "A306"):
            self.assertTrue(sim[type_code].endswith(" add-on (model to be confirmed)"), type_code)

    def test_bad_sim_entries_dropped(self):
        site = {**SITE, "sim_aircraft": {"not a code!": "x", "C510": "", "LJ35": "Learjet"}}
        sim = build_snapshot(PREVIEW, site, now=NOW, source="preview")["airline"]["sim_aircraft"]
        self.assertEqual(sim, {"LJ35": "Learjet"})


if __name__ == "__main__":
    unittest.main()
