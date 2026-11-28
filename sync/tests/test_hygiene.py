"""Public-repository hygiene. This repository is public and deploys on push to main, so no tracked file
may carry a machine path, a placeholder, an identity list, an ID of the deleted first airline or an
operator log. The forbidden strings are built from parts here, so this file does not trip its own checks."""

from __future__ import annotations

import csv
import json
import re
import subprocess
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TEXT = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".md", ".py", ".yml", ".yaml", ".html", ".css", ".csv", ".txt",
        ".svg", ".ps1", ".toml", ".xml"}


def tracked(*roots: str) -> list[Path]:
    try:
        listing = subprocess.run(["git", "ls-files", "-z", "--", *roots], cwd=REPO, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        raise unittest.SkipTest("git is not available to list the tracked files")
    return [REPO / name for name in listing.decode("utf-8").split("\0") if name]


def text_of(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


# Machine paths and workspace names (a), built from parts.
PATH_MARKERS = ["C:" + "\\", "C:" + "/", ":/" + "Users/", "App" + "Data", "Desk" + "top/", "Desk" + "top\\",
                "crossroads" + "-v2", "scratch" + "pad"]
# Generic system paths the brand render scripts may name (no user folder in them): the browser and the
# Windows font folder.
ALLOWED_PATHS = ["C:" + "/Windows/Fonts/", "C:" + "\\\\Windows\\\\Fonts\\\\",
                 "C:" + "\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe",
                 "C:" + "/Program Files/Google/Chrome/Application/chrome.exe"]
# Design placeholders that must never reach the site or the sync (c).
PLACEHOLDERS = ["{" + name for name in ("SLUG}", "FLEET:", "HUB:", "PREFIX:", "ROUTES:", "REG:", "BOOKING:", "DAY0}", "S1}", "VA_OPENED}")]
GENERATED_MODULES = ["strings.ts", "academy.ts", "fleet-profiles.ts", "livery-table.ts", "ratings.ts", "airport-facts.ts"]
# IDs of the deleted first airline (d): fleets, hub, the three setup bookings and the route-import IDs.
V1_FLEETS = range(int("321" + "99"), int("323" + "25") + 1)
V1_SINGLE = {int("86" + "97"), int("4875" + "826"), int("4875" + "854"), int("4875" + "919"), int("1421" + "7673")}
V1_ROUTE_IMPORTS = range(int("1421" + "4036"), int("1421" + "8001") + 1)
CHARTER_COLUMNS = ["Callsign", "Flight Number", "Departure Airport (ICAO/IATA)", "Arrival Airport (ICAO/IATA)", "Type",
                   "Types", "Start Date", "End Date", "Departure Time (HH:MM)", "Distance (NM)", "Tags", "Remarks"]
TOKEN_CELL = re.compile(r"^([{]FLEET:[A-Z0-9]{2,4}[}])(,[{]FLEET:[A-Z0-9]{2,4}[}])*$")


def string_values(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from string_values(item)
    elif isinstance(value, list):
        for item in value:
            yield from string_values(item)


class HygieneTests(unittest.TestCase):
    def test_a_no_machine_paths_or_workspace_names(self):
        for path in tracked("site", "sync", ".github", "brand", "README.md", "site.config.json", "vamsys-data/v2"):
            if path.suffix.lower() not in TEXT or not path.is_file():
                continue
            body = text_of(path)
            for allowed in ALLOWED_PATHS:
                body = body.replace(allowed, "")
            for marker in PATH_MARKERS:
                self.assertFalse(marker in body, f"{path.relative_to(REPO)} names {marker!r}")

    def test_b_no_email_address_in_the_config(self):
        self.assertNotIn("@", (REPO / "site.config.json").read_text(encoding="utf-8"))

    def test_c_no_placeholders(self):
        config = json.loads((REPO / "site.config.json").read_text(encoding="utf-8"))
        for value in string_values(config):
            self.assertNotIn("{" + "{", value)
            for token in PLACEHOLDERS:
                self.assertNotIn(token, value)
        for path in tracked("site/src", "sync"):
            if path.suffix.lower() not in TEXT or not path.is_file():
                continue
            body = text_of(path)
            for token in PLACEHOLDERS:
                self.assertNotIn(token, body, f"{path.relative_to(REPO)} holds {token!r}")
            if path.name in GENERATED_MODULES:
                self.assertNotIn("{" + "{", body, f"{path.relative_to(REPO)} holds an unfilled template")

    def test_d_no_ids_of_the_first_airline(self):
        roots = ("README.md", "brand", "site/src", "sync/crossroads_sync", "sync/tools", "sync/tests", "vamsys-data/v2")
        for path in tracked(*roots):
            # Code, docs and the v2 route files; the sync's runway and fuel tables are measurements, not IDs.
            if path.suffix.lower() not in {".py", ".ts", ".tsx", ".mjs", ".md", ".csv", ".ps1"} or not path.is_file():
                continue
            for number in map(int, re.findall(r"(?<![0-9.])[0-9]{4,8}(?![0-9.])", text_of(path))):
                self.assertFalse(number in V1_FLEETS or number in V1_SINGLE or number in V1_ROUTE_IMPORTS,
                                 f"{path.relative_to(REPO)} holds {number}, an ID of the deleted first airline")

    def test_e_only_the_three_published_change_logs(self):
        logs = sorted(p.name for p in tracked("vamsys-data") if p.name.startswith("ORWELL-" + "CHANGES"))
        self.assertEqual(logs, ["ORWELL-" + "CHANGES-" + n + ".md" for n in ("11", "12", "8")])

    def test_f_no_operator_files(self):
        for path in tracked("."):
            name = path.name
            self.assertFalse(name.upper().startswith(("STATE", "RUNBOOK", "SITTING")) or name.endswith("-log.md"), name)

    def test_g_identity_lists_are_secrets_seen_only_by_the_sync_step(self):
        names = ("OWNER" + "_PILOTS", "LEADERBOARD" + "_OPT_IN")
        for path in tracked(".github/workflows"):
            body = text_of(path)
            for name in names:
                self.assertNotIn("vars." + name, body, path.name)
                bare = len(re.findall(r"(?<![A-Z_])" + name, body))
                as_secret = body.count("secrets." + name)
                self.assertEqual(bare, as_secret, f"{path.name}: {name} outside secrets.{name}")
                if path.name != "sync-deploy.yml":
                    self.assertEqual(as_secret, 0, f"{path.name} receives {name}")
            self.assertIsNone(re.search(r"set -x|\bprintenv\b|^\s*(run:\s*)?env\s*$", body, re.M), path.name)
        deploy = text_of(REPO / ".github" / "workflows" / "sync-deploy.yml")
        step = deploy.split("- name: Pull vAMSYS snapshot", 1)[1].split("- name:", 1)[0]
        for name in names:
            self.assertEqual(step.count("secrets." + name), deploy.count("secrets." + name), name)
            self.assertEqual(deploy.count("secrets." + name), 1, name)

    def test_g2_only_main_deploys(self):
        # A manual run of the deploy workflow on another branch must build and test it, never publish it.
        deploy = text_of(REPO / ".github" / "workflows" / "sync-deploy.yml")
        job = deploy.split("\n  deploy:", 1)[1]
        self.assertRegex(job.split("\n    steps:", 1)[0], r"\n    if: github[.]ref == 'refs/heads/main'\n")

    def test_d2_no_pilot_id_of_the_founder(self):
        # The founder's own pilot ID on the airline is the content of a repository secret (the owner list);
        # test fixtures use fictional tokens instead. The first airline's public record keeps its history.
        founder = re.compile(r"\b" + "CRX" + "0001" + r"\b", re.I)
        for path in tracked("README.md", "site.config.json", "site/src", "site/tools", "sync", ".github"):
            if path.suffix.lower() not in TEXT or not path.is_file():
                continue
            self.assertIsNone(founder.search(text_of(path)), f"{path.relative_to(REPO)} names the founder's pilot ID")

    def test_h_route_files_hold_type_tokens_only(self):
        folder = REPO / "vamsys-data" / "v2"
        with (folder / "routes-v2.csv").open(encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            self.assertNotIn("Internal Remarks", reader.fieldnames or [])
            for row in reader:
                self.assertRegex(row["Fleet IDs"], TOKEN_CELL, row["Callsign"])
                self.assertEqual(row["ID"], "", row["Callsign"])
        charters = folder / "charters-v2.csv"
        if charters.exists():
            with charters.open(encoding="utf-8", newline="") as handle:
                reader = csv.DictReader(handle)
                self.assertEqual(reader.fieldnames, CHARTER_COLUMNS)
                for row in reader:
                    self.assertRegex(row["Types"], TOKEN_CELL, row["Callsign"])


if __name__ == "__main__":
    unittest.main()
