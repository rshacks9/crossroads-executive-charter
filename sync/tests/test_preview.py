from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from unittest import mock
from datetime import datetime, timezone
from pathlib import Path

from crossroads_sync.snapshot import build_snapshot

ROOT = Path(__file__).parents[1]
PREVIEW = json.loads((ROOT / "crossroads_sync" / "preview_raw.json").read_text(encoding="utf-8"))
SITE = json.loads((ROOT.parent / "site.config.json").read_text(encoding="utf-8"))
NOW = datetime(2026, 11, 10, 18, 0, tzinfo=timezone.utc)

# tools/ is not a package, so the builder is loaded from its file.
_spec = importlib.util.spec_from_file_location("build_preview", ROOT / "tools" / "build_preview.py")
build_preview = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_preview)


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = build_snapshot(PREVIEW, SITE, now=NOW, source="preview")

    def test_preview_never_contains_invented_activity(self):
        self.assertEqual(self.snapshot["live"], [])
        self.assertEqual(self.snapshot["recent_flights"], [])
        self.assertIsNone(self.snapshot["stats"]["all_time"])
        self.assertIsNone(self.snapshot["stats"]["last_30_days"])

    def test_preview_mirrors_the_vamsys_setup(self):
        # Updates 1-6 (58 routes), update 7 (100), update 8 (134: 114 new, 20 restored) and updates 9-11
        # (18 new) as imported 2026-11-11, round 13 (6 new routes, KBAF, the Piper M600) on 2026-11-12, and
        # round 14b (fleet edits only: the Citation Sovereign+ and the Piper M500) on 2026-11-15.
        self.assertEqual(len(self.snapshot["routes"]), 316)
        self.assertEqual(len(self.snapshot["fleet"]), 22)
        self.assertEqual(len(self.snapshot["airports"]), 113)
        self.assertEqual(self.snapshot["hubs"][0]["airports"], ["KTYQ", "KIND"])

    def test_hub_rule_small_jets_ktyq_everything_else_kind(self):
        # KTYQ takes the two Piper turboprops (M500 and M600) and light and mid jets up to Citation X size;
        # KIND takes everything bigger.
        small = {"P46T", "M600", "C510", "PRM1", "C25C", "LJ35", "E55P", "H25B", "C680", "C750"}
        for route in self.snapshot["routes"]:
            ends = {route["from"], route["to"]}
            if ends == {"KTYQ", "KIND"}:
                # CRX733/734, the base-to-base positioning leg, is flown by the KTYQ jets.
                self.assertTrue(set(route["types"]) <= small, route)
                continue
            if "KTYQ" in ends:
                self.assertTrue(set(route["types"]) <= small, route)
            if "KIND" in ends:
                self.assertTrue(set(route["types"]).isdisjoint(small), route)

    def test_weekly_group_flight_from_the_config(self):
        # Sundays at 20:00 UTC, window to 21:30 UTC; the first date is set once the first Sunday Event reads back.
        self.assertEqual(self.snapshot["airline"]["group_flight"], {"weekday": "Sunday", "utc": "20:00", "window_end_utc": "21:30"})

    def test_new_jets_and_registrations(self):
        regs = {f["code"]: f["registrations"] for f in self.snapshot["fleet"]}
        self.assertEqual(regs["PRM1"], ["N390CR"])
        self.assertEqual(regs["C750"], ["N750CR"])
        self.assertEqual(regs["H25B"], ["N800CR"])
        self.assertEqual(regs["E55P"], ["N300CR"])
        phenom = [r for r in self.snapshot["routes"] if "E55P" in r["types"]]
        self.assertGreater(len(phenom), 130)
        # Round 13: the Piper M600 flies only Westfield-Barnes to Bradley and back.
        self.assertEqual(regs["M600"], ["N600CR"])
        m600 = sorted(r["callsign"] for r in self.snapshot["routes"] if "M600" in r["types"])
        self.assertEqual(m600, ["CRX751", "CRX752"])
        hawker = [r for r in self.snapshot["routes"] if "H25B" in r["types"]]
        self.assertGreater(len(hawker), 50)
        # Round 14b: the Citation Sovereign+ joins 148 light and mid-size routes and the Piper M500 84 of the
        # shorter ones. The M500 stays off the mountain fields and London City; the Sovereign+ stays off
        # London City and Santa Monica.
        self.assertEqual(regs["C680"], ["N680CR"])
        self.assertEqual(regs["P46T"], ["N500CR"])
        sovereign = [r for r in self.snapshot["routes"] if "C680" in r["types"]]
        m500 = [r for r in self.snapshot["routes"] if "P46T" in r["types"]]
        self.assertEqual(len(sovereign), 148)
        self.assertEqual(len(m500), 84)
        mountain = {"KASE", "KEGE", "KJAC", "KSUN", "KMTJ", "KHDN", "KBZN", "KTRK", "EGLC"}
        for route in m500:
            self.assertTrue(mountain.isdisjoint({route["from"], route["to"]}), route)
        for route in sovereign:
            self.assertTrue({"EGLC", "KSMO"}.isdisjoint({route["from"], route["to"]}), route)

    def test_fleet_capacity_matches_the_orwell_fleet_forms(self):
        # Type and Max Passengers (or Max Freight, kg) of all 22 Orwell fleet forms, read 2026-11-17. The
        # Phenom 300E has 7 seats in Orwell; the preview said 9 until then.
        orwell = {
            "C510": ("pax", 4), "C25C": ("pax", 9), "LJ35": ("pax", 8), "C700": ("pax", 12),
            "E175": ("pax", 76), "E190": ("pax", 100), "GLF6": ("pax", 16), "GA7C": ("pax", 19),
            "B752": ("pax", 180), "A346": ("pax", 100), "BCS3": ("pax", 48), "MD11": ("cargo", 91000),
            "A306": ("cargo", 48000), "A388": ("pax", 150), "B77L": ("cargo", 102000), "PRM1": ("pax", 6),
            "C750": ("pax", 8), "H25B": ("pax", 8), "E55P": ("pax", 7), "M600": ("pax", 5),
            "C680": ("pax", 10), "P46T": ("pax", 5),
        }
        shown = {f["code"]: (f["type"], f["max_pax"] if f["type"] == "pax" else f["max_cargo"])
                 for f in self.snapshot["fleet"]}
        self.assertEqual(shown, orwell)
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

    def test_cargo_routes_flagged_and_freighters_only(self):
        cargo = [r for r in self.snapshot["routes"] if r["kind"] == "cargo"]
        self.assertEqual(len(cargo), 20)
        self.assertTrue(all(set(r["types"]) <= {"MD11", "A306", "B77L"} for r in cargo))

    def test_divisions_cover_every_fleet_exactly_once(self):
        divisions = self.snapshot["airline"]["divisions"]
        assigned = [code for d in divisions for code in d["fleets"]]
        self.assertEqual(sorted(assigned), sorted(f["code"] for f in self.snapshot["fleet"]))
        self.assertEqual(len(assigned), len(set(assigned)))

    def test_division_summaries_are_published_whole(self):
        # snapshot.py cuts a summary longer than 320 characters at a word and adds an ellipsis; the config's
        # own summaries must never be cut.
        summaries = {d["name"]: d["summary"] for d in self.snapshot["airline"]["divisions"]}
        for division in SITE["divisions"]:
            self.assertEqual(summaries[division["name"]], division["summary"], division["name"])

    def test_bad_division_entries_are_dropped(self):
        site = {**SITE, "divisions": [{"name": ""}, {"name": "X", "fleets": ["bad code!", "C510"], "base": "nope!"}, "junk"]}
        divisions = build_snapshot(PREVIEW, site, now=NOW, source="preview")["airline"]["divisions"]
        self.assertEqual(divisions, [{"name": "X", "summary": None, "base": None, "fleets": ["C510"]}])


class BuilderTests(unittest.TestCase):
    HEADER = ("ID,Departure Airport (ICAO/IATA),Arrival Airport (ICAO/IATA),Type,Callsign,Flight Number,"
              "Fleet IDs,_delete,Service Days,Tags,Is Hidden\n")

    def build(self, *rows: str) -> dict:
        """Run the builder on one import file made of these rows (no file is written)."""
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "routes.csv"
            path.write_text(self.HEADER + "".join(rows), encoding="utf-8")
            with mock.patch.object(build_preview, "ROUTES_CSV", [(path, 1)]):
                return build_preview.build_raw()

    def test_committed_preview_matches_the_builder(self):
        # Rebuild with: python -B tools/build_preview.py
        self.assertEqual(build_preview.build_raw(), PREVIEW)

    def test_hidden_routes_stay_hidden(self):
        raw = self.build(",KTYQ,KTEB,scheduled,CRX101,CX101,32199,FALSE,,executive,TRUE\n",
                         ",KTEB,KTYQ,scheduled,CRX102,CX102,32199,FALSE,,executive,\n")
        self.assertEqual([(r["callsign"], r["hidden"]) for r in raw["routes"]], [("CRX101", True), ("CRX102", False)])
        snapshot = build_snapshot(raw, SITE, now=NOW, source="preview")
        self.assertEqual([r["callsign"] for r in snapshot["routes"]], ["CRX102"])

    def test_rows_the_preview_cannot_mirror_stop_the_build(self):
        for row in (",KTYQ,KTEB,scheduled,CRX101,CX101,32199,TRUE,,executive,FALSE\n",
                    ",KTYQ,KTEB,scheduled,CRX101,CX101,32199,FALSE,\"1,2\",executive,FALSE\n",
                    ",KTYQ,KTEB,scheduled,CRX101,CX101,32199,FALSE,,executive,maybe\n"):
            with self.subTest(row=row), self.assertRaises(SystemExit):
                self.build(row)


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

    def test_bad_sim_entries_dropped(self):
        site = {**SITE, "sim_aircraft": {"not a code!": "x", "C510": "", "LJ35": "Learjet"}}
        sim = build_snapshot(PREVIEW, site, now=NOW, source="preview")["airline"]["sim_aircraft"]
        self.assertEqual(sim, {"LJ35": "Learjet"})


if __name__ == "__main__":
    unittest.main()
