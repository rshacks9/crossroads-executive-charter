from __future__ import annotations

import copy
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path

from crossroads_sync import SCHEMA
from crossroads_sync.snapshot import build_snapshot, minutes_from_hms, plain_text, text, timestamp

SAMPLE = json.loads((Path(__file__).parents[1] / "crossroads_sync" / "sample_raw.json").read_text(encoding="utf-8"))
NOW = datetime(2026, 11, 10, 18, 0, tzinfo=timezone.utc)
SITE = {"name": "Crossroads Executive & Charter", "join_url": "https://example.test/join"}


def build(raw=None, site=None, **kwargs):
    return build_snapshot(raw if raw is not None else SAMPLE, site if site is not None else SITE, now=NOW, source="sample", **kwargs)


class AllowlistTests(unittest.TestCase):
    def test_private_fields_never_reach_snapshot(self):
        dumped = json.dumps(build())
        for secret in ("never published", "internal_remarks", "internal_note", "pilot_id", "simbrief"):
            self.assertNotIn(secret, dumped)

    def test_pilot_usernames_hidden_by_default(self):
        snapshot = build()
        self.assertTrue(snapshot["live"])
        self.assertTrue(all(flight["pilot"] is None for flight in snapshot["live"]))
        self.assertNotIn("sample.pilot1", json.dumps(snapshot))

    def test_pilot_usernames_only_when_opted_in(self):
        snapshot = build(site={**SITE, "show_pilot_names": True})
        self.assertEqual({f["pilot"] for f in snapshot["live"]}, {"sample.pilot1", "sample.pilot2", "sample.pilot3"})

    def test_truthy_non_boolean_does_not_opt_in(self):
        snapshot = build(site={**SITE, "show_pilot_names": "yes"})
        self.assertTrue(all(flight["pilot"] is None for flight in snapshot["live"]))


class ContentTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = build()

    def test_envelope(self):
        self.assertEqual(self.snapshot["schema"], SCHEMA)
        self.assertEqual(self.snapshot["source"], "sample")
        self.assertEqual(self.snapshot["generated_at"], "2026-11-10T18:00:00Z")
        self.assertEqual(self.snapshot["unavailable"], [])

    def test_hidden_fleet_and_aircraft_excluded(self):
        codes = [f["code"] for f in self.snapshot["fleet"]]
        self.assertNotIn("TRN1", codes)
        cj4 = next(f for f in self.snapshot["fleet"] if f["code"] == "C25C")
        self.assertEqual(cj4["aircraft_count"], 3)
        self.assertNotIn("N523CX", cj4["registrations"])

    def test_hidden_routes_excluded_and_joined(self):
        numbers = [r["flight_number"] for r in self.snapshot["routes"]]
        self.assertNotIn("999", numbers)
        route = next(r for r in self.snapshot["routes"] if r["flight_number"] == "101")
        self.assertEqual((route["from"], route["to"]), ("KTYQ", "KTEB"))
        self.assertEqual(route["types"], ["C25C", "C700"])
        self.assertEqual(route["duration_min"], 115)

    def test_only_accepted_pireps_newest_first(self):
        recent = self.snapshot["recent_flights"]
        self.assertEqual([r["callsign"] for r in recent], ["CXC102", "CXC700", "CXC930", "CXC305"])
        self.assertEqual(recent[0]["duration_min"], 127)
        self.assertEqual(recent[0]["aircraft"], "C700")

    def test_past_events_dropped_and_markup_stripped(self):
        names = [e["name"] for e in self.snapshot["events"]]
        self.assertNotIn("Past event (filtered out)", names)
        first = self.snapshot["events"][0]
        self.assertNotIn("<", first["description"])
        self.assertIn("CXC210", first["description"])

    def test_airports_only_those_referenced(self):
        airports = self.snapshot["airports"]
        self.assertIn("KSDL", airports)
        self.assertEqual(airports["KIND"]["lat"], 39.7173)
        for route in self.snapshot["routes"]:
            self.assertIn(route["from"], airports)
            self.assertIn(route["to"], airports)

    def test_stats(self):
        all_time = self.snapshot["stats"]["all_time"]
        self.assertEqual(all_time["flights"], 1284)
        self.assertEqual(all_time["flight_hours"], 2630)


class RobustnessTests(unittest.TestCase):
    def test_empty_raw_still_builds(self):
        snapshot = build(raw={})
        self.assertEqual(snapshot["fleet"], [])
        self.assertEqual(snapshot["live"], [])
        self.assertIsNone(snapshot["stats"]["all_time"])

    def test_garbage_values_are_dropped_not_crashing(self):
        raw = copy.deepcopy(SAMPLE)
        raw["fleet"].append({"id": True, "code": "BAD"})
        raw["fleet"][0]["image_url"] = "javascript:alert(1)"
        raw["airports"][0]["latitude"] = float("nan")
        raw["routes"].append({"departure_id": 404, "arrival_id": 1})
        raw["flight_map"]["data"].append({"departureAirport": None})
        raw["ranks"].append("not a dict")
        snapshot = build(raw=raw)
        self.assertNotIn("javascript", json.dumps(snapshot))
        self.assertIsNone(snapshot["airports"]["KIND"]["lat"])
        self.assertEqual(len(snapshot["live"]), 3)

    def test_non_https_site_links_dropped(self):
        snapshot = build(site={"join_url": "http://insecure.test", "discord_url": "https://discord.gg/x"})
        self.assertIsNone(snapshot["airline"]["join_url"])
        self.assertEqual(snapshot["airline"]["discord_url"], "https://discord.gg/x")

    def test_unknown_source_rejected(self):
        with self.assertRaises(ValueError):
            build_snapshot({}, {}, now=NOW, source="other")

    def test_unavailable_listed(self):
        self.assertEqual(build(unavailable=["events", "flight_map", "events"])["unavailable"], ["events", "flight_map"])


class AutomationTests(unittest.TestCase):
    """automation_flights in site.config.json: the founder's flights flown with his automation tools."""

    @staticmethod
    def flagged(snapshot):
        return [f["callsign"] for f in snapshot["live"] + snapshot["recent_flights"] if f["automation"]]

    @staticmethod
    def with_bookings():
        """The sample with PIREP booking ids as vAMSYS gives them: CXC102 was flown from booking 41, CXC700 has none."""
        raw = copy.deepcopy(SAMPLE)
        raw["pireps"][0]["booking_id"] = 41
        raw["pireps"][1]["booking_id"] = None
        return raw

    def test_nothing_is_flagged_without_a_list(self):
        snapshot = build()
        self.assertTrue(snapshot["live"] and snapshot["recent_flights"])
        self.assertTrue(all(f["automation"] is False for f in snapshot["live"] + snapshot["recent_flights"]))

    def test_a_pirep_id_flags_that_pirep(self):
        self.assertEqual(self.flagged(build(site={**SITE, "automation_flights": [{"pirep_id": 500}]})), ["CXC700"])

    def test_a_booking_id_flags_the_flight_in_the_air_and_the_pirep_filed_from_it(self):
        # Booking 1 is CXC101 in the air (the flight map's bookingId); booking 41 is CXC102's PIREP.
        site = {**SITE, "automation_flights": [{"booking_id": 1}, {"booking_id": 41}]}
        self.assertEqual(self.flagged(build(raw=self.with_bookings(), site=site)), ["CXC101", "CXC102"])

    def test_one_entry_can_give_both_ids(self):
        site = {**SITE, "automation_flights": [{"booking_id": 2, "pirep_id": 500, "note": "CXC512 and a PIREP"}]}
        self.assertEqual(self.flagged(build(site=site)), ["CXC512", "CXC700"])

    def test_callsigns_and_dates_flag_nothing_because_every_pilot_shares_them(self):
        # A route's callsign belongs to the route: another pilot's CXC102 on the same day.
        raw = copy.deepcopy(SAMPLE)
        other = copy.deepcopy(raw["pireps"][0])
        other.update({"id": 999001, "pilot_id": 424242})
        raw["pireps"].append(other)
        entries = [{"callsign": "CXC102", "date": "2026-11-10"}, {"callsign": "CXC101", "date": "2026-11-10"}]
        self.assertEqual(self.flagged(build(raw=raw, site={**SITE, "automation_flights": entries})), [])
        # Listed by its PIREP, the founder's CXC102 is labelled and the other pilot's is not.
        recent = build(raw=raw, site={**SITE, "automation_flights": [{"pirep_id": 501}]})["recent_flights"]
        self.assertEqual(sorted(r["automation"] for r in recent if r["callsign"] == "CXC102"), [False, True])

    def test_incomplete_or_malformed_entries_flag_nothing(self):
        entries = [
            {"callsign": "CXC102", "date": "2026-11-10"},
            {"note": "CXC101"},
            {"booking_id": True},
            {"booking_id": "1"},
            {"booking_id": 1.0},
            {"booking_id": 0},
            {"booking_id": -41},
            {"pirep_id": True},
            {"pirep_id": "501"},
            {"pirep_id": 501.0},
            {"pirep_id": -501},
            "CXC102",
            None,
            501,
        ]
        self.assertEqual(self.flagged(build(raw=self.with_bookings(), site={**SITE, "automation_flights": entries})), [])
        for value in ("CXC102", {"booking_id": 1}, 501):
            with self.subTest(value=value):
                self.assertEqual(self.flagged(build(site={**SITE, "automation_flights": value})), [])

    def test_ids_from_vamsys_must_be_whole_numbers_too(self):
        raw = self.with_bookings()
        raw["flight_map"]["data"][0]["bookingId"] = True
        raw["flight_map"]["data"][1]["bookingId"] = "2"
        raw["pireps"][0]["booking_id"] = "41"
        site = {**SITE, "automation_flights": [{"booking_id": 1}, {"booking_id": 2}, {"booking_id": 41}]}
        self.assertEqual(self.flagged(build(raw=raw, site=site)), [])

    def test_a_nonsense_flight_length_does_not_stop_the_sync(self):
        raw = copy.deepcopy(SAMPLE)
        raw["pireps"][0]["flight_length"] = 10**11
        self.assertEqual(self.flagged(build(raw=raw, site={**SITE, "automation_flights": [{"pirep_id": 501}]})), ["CXC102"])

    def test_the_list_and_the_ids_never_reach_the_snapshot(self):
        raw = self.with_bookings()
        raw["pireps"][1]["id"] = 987654
        raw["flight_map"]["data"][2]["bookingId"] = 4875999
        site = {**SITE, "automation_flights": [{"pirep_id": 987654}, {"booking_id": 4875999, "note": "private-note"}]}
        snapshot = build(raw=raw, site=site)
        self.assertEqual(self.flagged(snapshot), ["CXC815", "CXC700"])
        dumped = json.dumps(snapshot)
        for leaked in ("automation_flights", "pirep_id", "booking_id", "bookingId", "987654", "4875999", "private-note"):
            self.assertNotIn(leaked, dumped)

    def test_automation_entries_have_positive_ids(self):
        # Shape only: real v2 automation flights are added before take-off (README); v1 entries are gone.
        config = json.loads((Path(__file__).parents[2] / "site.config.json").read_text(encoding="utf-8"))
        whole = lambda v: isinstance(v, int) and not isinstance(v, bool) and v > 0
        for entry in config["automation_flights"]:
            with self.subTest(entry=entry):
                self.assertTrue(whole(entry.get("booking_id")) or whole(entry.get("pirep_id")))


class GroupFlightTests(unittest.TestCase):
    def test_weekday_and_utc_time_are_kept(self):
        site = {**SITE, "group_flight": {"weekday": " sunday ", "utc": "20:00"}}
        self.assertEqual(build(site=site)["airline"]["group_flight"], {"weekday": "Sunday", "utc": "20:00"})

    def test_the_first_date_is_kept_when_it_falls_on_that_weekday(self):
        sunday = {"weekday": "Sunday", "utc": "20:00"}
        site = {**SITE, "group_flight": {**sunday, "first": " 2026-11-22 "}}
        self.assertEqual(build(site=site)["airline"]["group_flight"], {**sunday, "first": "2026-11-22"})
        for first in ("2026-11-21", "22/11/2026", "2026-02-30", 20261122, None, ""):
            with self.subTest(first=first):
                site = {**SITE, "group_flight": {**sunday, "first": first}}
                self.assertEqual(build(site=site)["airline"]["group_flight"], sunday)

    def test_none_unless_both_are_valid(self):
        self.assertIsNone(build()["airline"]["group_flight"])
        for value in (
            None,
            "Sunday 20:00",
            {"weekday": "Sun", "utc": "20:00"},
            {"weekday": "Sunday", "utc": "8pm"},
            {"weekday": "Sunday", "utc": "24:00"},
            {"weekday": "Sunday", "utc": "20:00:00"},
            {"weekday": "Sunday"},
            {"utc": "20:00"},
            {"weekday": 7, "utc": "20:00"},
        ):
            with self.subTest(value=value):
                self.assertIsNone(build(site={**SITE, "group_flight": value})["airline"]["group_flight"])


class HelperTests(unittest.TestCase):
    def test_minutes_from_hms(self):
        self.assertEqual(minutes_from_hms("01:55:00"), 115)
        self.assertEqual(minutes_from_hms("2:05"), 125)
        self.assertEqual(minutes_from_hms("00:44:30"), 45)
        self.assertIsNone(minutes_from_hms("soon"))

    def test_timestamp_normalises_to_utc(self):
        self.assertEqual(timestamp("2026-11-10T13:00:00-05:00"), "2026-11-10T18:00:00Z")
        self.assertEqual(timestamp("2026-11-10 18:00:00"), "2026-11-10T18:00:00Z")
        self.assertIsNone(timestamp("not a date"))

    def test_plain_text(self):
        self.assertEqual(plain_text("<p>Hi &amp; <b>welcome</b></p>"), "Hi & welcome")
        self.assertTrue(plain_text("x" * 1000, 10).endswith("…"))

    def test_text_within_the_limit_is_unchanged(self):
        line = "Light jets to Teterboro, Aspen, Toronto, Geneva and Le Bourget."
        self.assertEqual(text(line, len(line)), line)
        self.assertEqual(text(line, 320), line)
        self.assertEqual(text("  Teterboro,\n\tAspen  "), "Teterboro, Aspen")

    def test_text_is_never_cut_inside_a_word(self):
        line = "Light jets to Teterboro, Aspen, Toronto, Geneva and Le Bourget."
        self.assertEqual(text(line, 42), "Light jets to Teterboro, Aspen, Toronto…")
        self.assertEqual(text(line, 62), "Light jets to Teterboro, Aspen, Toronto, Geneva and Le…")
        for limit in range(8, len(line)):
            cut = text(line, limit)
            kept = cut[:-1]
            self.assertTrue(cut.endswith("…"), cut)
            self.assertLessEqual(len(cut), limit, cut)
            self.assertTrue(line.startswith(kept), cut)
            # The kept text ends where a word ends: a space or a comma follows it in the original.
            self.assertIn(line[len(kept)], " ,", cut)
        # One long word has no boundary to cut at, so it is cut at the limit.
        self.assertEqual(text("x" * 1000, 10), "x" * 9 + "…")

    def test_division_summaries_kept_whole_up_to_320_characters(self):
        sentence = "Teterboro, Aspen, Boca Raton, Vail, Toronto, Geneva and Le Bourget."
        whole, too_long = " ".join([sentence] * 4), " ".join([sentence] * 5)
        site = {**SITE, "divisions": [{"name": "Executive", "summary": whole}, {"name": "Long", "summary": too_long}]}
        divisions = build(site=site)["airline"]["divisions"]
        self.assertGreater(len(whole), 240)
        self.assertEqual(divisions[0]["summary"], whole)
        cut = divisions[1]["summary"]
        self.assertTrue(cut.endswith("…"))
        self.assertLessEqual(len(cut), 320)
        self.assertIn(too_long[len(cut) - 1], " ,")


class V2SettingsTests(unittest.TestCase):
    CONFIG = json.loads((Path(__file__).parents[2] / "site.config.json").read_text(encoding="utf-8"))

    def test_features_keep_only_the_known_keys_and_only_exact_true(self):
        features = build(site={**SITE, "features": {"glex": True, "badges": "yes", "made_up": True, "scoring": 1}})["airline"]["features"]
        self.assertEqual(len(features), 16)
        self.assertNotIn("made_up", features)
        self.assertEqual([k for k, v in features.items() if v], ["glex"])
        self.assertEqual(set(build()["airline"]["features"].values()), {False})
        self.assertEqual(set(self.CONFIG["features"]), set(features))

    def test_schedule_status_va_opened_and_vamsys_settings_are_validated(self):
        airline = build(site={**SITE, "schedule_status": "entered", "va_opened": "2026-11",
                              "vamsys_settings": {"booking_validity_h": 16, "pirep_reply_days": 7}})["airline"]
        self.assertEqual((airline["schedule_status"], airline["va_opened"]), ("entered", "2026-11"))
        self.assertEqual(airline["vamsys_settings"], {"booking_validity_h": 16, "pirep_reply_days": 7})
        odd = build(site={**SITE, "schedule_status": "live", "va_opened": "2026-13",
                          "vamsys_settings": {"booking_validity_h": 0, "pirep_reply_days": True}})["airline"]
        self.assertEqual((odd["schedule_status"], odd["va_opened"]), ("planned", None))
        self.assertEqual(odd["vamsys_settings"], {"booking_validity_h": None, "pirep_reply_days": None})
        self.assertEqual(build()["airline"]["schedule_status"], "planned")

    def test_operator_settings_never_reach_the_snapshot(self):
        dumped = json.dumps(build(site=self.CONFIG))
        for key in ("live_gate", "last_good", "route_ratio", "automation_flights", "summary_glex", "show_pilot_names"):
            self.assertNotIn(key, dumped)

    def test_group_flight_window_and_automation(self):
        flight = {"weekday": "Sunday", "utc": "20:00", "window_end_utc": "21:30", "automation": True}
        self.assertEqual(build(site={**SITE, "group_flight": flight})["airline"]["group_flight"], flight)
        odd = {**flight, "window_end_utc": "9pm", "automation": "yes"}
        self.assertEqual(build(site={**SITE, "group_flight": odd})["airline"]["group_flight"], {"weekday": "Sunday", "utc": "20:00"})

    def test_the_global_6000_is_published_only_under_its_flag(self):
        raw = copy.deepcopy(SAMPLE)
        first = raw["fleet"][0]
        raw["fleet"].append({**first, "id": 990, "code": "GLEX", "name": "Bombardier Global 6000"})
        raw["routes"][0]["fleet_ids"] = list(raw["routes"][0]["fleet_ids"]) + [990]
        site = {**SITE, "divisions": [{"name": "Executive", "summary": "Plain.", "summary_glex": "With the Global 6000.", "fleets": ["C25C", "GLEX"]}]}
        off = build(raw=raw, site=site)
        self.assertNotIn("GLEX", json.dumps(off))
        self.assertNotIn("Global 6000", json.dumps(off))
        self.assertEqual(off["airline"]["divisions"][0]["summary"], "Plain.")
        on = build(raw=raw, site={**site, "features": {"glex": True}})
        self.assertIn("GLEX", [f["code"] for f in on["fleet"]])
        self.assertIn("GLEX", [t for r in on["routes"] for t in r["types"]])
        self.assertEqual(on["airline"]["divisions"][0], {"name": "Executive", "summary": "With the Global 6000.", "base": None, "fleets": ["C25C", "GLEX"]})

    def test_route_dates(self):
        raw = copy.deepcopy(SAMPLE)
        base = raw["routes"][0]
        raw["routes"] = [
            {**base, "callsign": "OPEN"},
            {**base, "callsign": "TODAY", "end_date": "2026-11-10"},
            {**base, "callsign": "GONE", "end_date": "2026-11-09"},
            {**base, "callsign": "LATER", "start_date": "2026-12-01", "endDate": "2027-01-01 12:00:00"},
            {**base, "callsign": "FAR", "start_date": "2028-01-01"},
        ]
        routes = {r["callsign"]: r for r in build(raw=raw)["routes"]}
        self.assertEqual(sorted(routes), ["LATER", "OPEN", "TODAY"])
        self.assertEqual((routes["OPEN"]["start"], routes["OPEN"]["end"]), (None, None))
        self.assertEqual(routes["TODAY"]["end"], "2026-11-10T23:59:59Z")
        self.assertEqual((routes["LATER"]["start"], routes["LATER"]["end"]), ("2026-12-01T00:00:00Z", "2027-01-01T12:00:00Z"))

    def test_schema_version(self):
        self.assertEqual(SCHEMA, "crossroads-public/2")
        self.assertIsNone(build()["fallback_since"])


if __name__ == "__main__":
    unittest.main()
