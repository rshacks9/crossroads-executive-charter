import unittest
from pathlib import Path
from reconcile_academy_ranges import EXPECTED, summary_for


class SummaryTests(unittest.TestCase):
    def test_all_twenty_summaries_use_verified_counts_and_ranges(self):
        expected = {
            "P46T": (800, 158), "M600": (1100, 214), "C510": (950, 190),
            "PRM1": (1150, 227), "LJ35": (1700, 300), "E55P": (1950, 304),
            "H25B": (2300, 308), "C680": (2400, 308), "C750": (2900, 316),
            "C700": (3300, 322), "GLF6": (6500, 374), "GA7C": (7000, 374),
            "BCS3": (3000, 318), "A346": (7000, 374), "A388": (7500, 374),
            "E190": (1900, 304), "B752": (3500, 332), "A306": (2400, 308),
            "MD11": (4000, 356), "B77L": (4800, 364),
        }
        self.assertEqual(set(expected), EXPECTED)
        for code, (range_nm, count) in expected.items():
            summary = summary_for(code)
            self.assertIn(f"planning range of {range_nm:,} nm", summary)
            self.assertIn(f"eligible on {count} of the 374 live routes", summary)
            self.assertIn("no role, base, runway or passenger/cargo filter", summary)


class SourceTests(unittest.TestCase):
    def test_sources_have_range_summaries_and_no_retired_exclusions(self):
        root = Path(__file__).resolve().parents[4]
        retired = [
            "never flies to our mountain airports", "no mountain airports", "does not fly to our mountain airports",
            "never Teterboro", "only to runways", "only onto runways", "only airliner", "own hop", "own pair",
            "v2 network plan", "### All A340-600 routes", "### Every Mustang route", "### Every Citation X route",
            "### Every M500 route", "### All ten pairs",
        ]
        for code in EXPECTED:
            for folder in (root / "crossroads-v2" / "academy", root / "crossroads-v2" / "build" / "academy-merged"):
                text = (folder / f"{code}.md").read_text(encoding="utf-8")
                self.assertIn(summary_for(code), text, code)
                for phrase in retired:
                    self.assertNotIn(phrase, text, (code, phrase))


if __name__ == "__main__":
    unittest.main()
