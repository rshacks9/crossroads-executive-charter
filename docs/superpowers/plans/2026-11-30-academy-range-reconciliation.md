# Academy Range Reconciliation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make all 20 public academy pages agree with the live range-only aircraft eligibility rule while preserving procedures and Flight Coach content.

**Architecture:** Apply one deterministic transformation to the canonical academy Markdown and the already-merged copy, regenerate HTML and typed public data, then verify and deploy. Summaries come from the verified 374-route audit and public fleet metadata, not hand-entered route counts.

**Tech Stack:** Python standard library, Markdown, TypeScript/React, Vitest, unittest, GitHub Actions.

## Global Constraints

- Eligibility is exactly `range_nm >= great-circle route distance`; no role, base, runway, mountain-airport or passenger/cargo filter.
- Public academy coverage remains the existing 20 types; E175, CJ4 and GLEX remain excluded from the academy index and GLEX remains hidden everywhere.
- Do not change aircraft procedures, Flight Coach profiles, ratings, route IDs, schedules, tags, liveries, subscriptions, credentials, Discord, registration, join/login URLs or live API flags.
- Do not imply an aircraft/runway combination has been simulator-tested. Retain runway data only as performance-planning guidance.
- Keep `crossroads-v2/academy/*.md`, `crossroads-v2/build/academy-merged/*.md`, HTML copies and `site/src/academy-data.ts` synchronized. Do not re-run the academy merge and duplicate Flight Coach sections.
- Every unexpected source structure or replacement string must stop the script with an error.

---

### Task 1: Data-driven range summaries

**Files:**
- Create: `research/type-checks/reconcile_academy_ranges.py`
- Create: `research/type-checks/test_academy_range_reconciliation.py`
- Read: `crossroads-v2/apply/import/fleet-range-expansion/route-fleet-range-summary.json`
- Read: `site-publish/crossroads-site/site/public/data/snapshot.json`

**Interfaces:**
- Consumes: `routes_per_type`, `ranges_nm`, `live_routes` from the audit JSON and fleet `code`/`name` from the public snapshot.
- Produces: `EXPECTED`, `summary_for(code)`, `replace_where_section(code, text)`, `reconcile_file(code, path)`.

- [ ] **Step 1: Write the failing test**

```python
import unittest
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

if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `python -B research/type-checks/test_academy_range_reconciliation.py`
Expected: FAIL with `ModuleNotFoundError: No module named 'reconcile_academy_ranges'`.

- [ ] **Step 3: Implement the summary and section transformation**

```python
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[2]
SUMMARY_PATH = ROOT / "crossroads-v2" / "apply" / "import" / "fleet-range-expansion" / "route-fleet-range-summary.json"
SNAPSHOT_PATH = ROOT / "site-publish" / "crossroads-site" / "site" / "public" / "data" / "snapshot.json"
EXPECTED = {
    "P46T", "M600", "C510", "PRM1", "LJ35", "E55P", "H25B", "C680", "C750", "C700",
    "GLF6", "GA7C", "BCS3", "A346", "A388", "E190", "B752", "A306", "MD11", "B77L",
}
AUDIT = json.loads(SUMMARY_PATH.read_text(encoding="utf-8"))
SNAPSHOT = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
NAMES = {fleet["code"]: fleet["name"] for fleet in SNAPSHOT["fleet"]}

def summary_for(code):
    name = NAMES[code]
    range_nm = AUDIT["ranges_nm"][code]
    count = AUDIT["routes_per_type"][code]
    total = AUDIT["live_routes"]
    return (
        f"The {name} has a Crossroads planning range of {range_nm:,} nm and is eligible on {count} "
        f"of the {total} live routes under the range-only rule. Every public type whose range covers a leg "
        "is an option; no role, base, runway or passenger/cargo filter narrows that list.\n\n"
        f"Phoenix and the [public fleet page](https://flycrossroads.com/#/fleet/{code}) carry the complete "
        "allow-list. The routes below are selected examples for learning the type, not a complete schedule. "
        "Evaluate runway length, elevation, weather and aircraft performance for every leg."
    )

def replace_where_section(code, text):
    heading = re.search(r"^## Where we fly it\s*$", text, re.MULTILINE)
    if not heading:
        raise RuntimeError(f"{code}: missing Where we fly it heading")
    next_heading = re.search(r"^### .+$", text[heading.end():], re.MULTILINE)
    if not next_heading:
        raise RuntimeError(f"{code}: missing subsection after Where we fly it")
    end = heading.end() + next_heading.start()
    return text[:heading.end()] + "\n\n" + summary_for(code) + "\n\n" + text[end:]
```

- [ ] **Step 4: Run the summary tests to verify they pass**

Run: `python -B research/type-checks/test_academy_range_reconciliation.py`
Expected: `Ran 1 test ... OK`.

- [ ] **Step 5: Commit the tested summary generator**

```bash
git add research/type-checks/reconcile_academy_ranges.py research/type-checks/test_academy_range_reconciliation.py
git commit -m "Generate academy range summaries from verified route data"
```

---

### Task 2: Reconcile canonical and merged academy sources

**Files:**
- Modify: `research/type-checks/reconcile_academy_ranges.py`
- Modify: `research/type-checks/test_academy_range_reconciliation.py`
- Modify: `crossroads-v2/academy/{20 public type codes}.md`
- Modify: `crossroads-v2/academy/{20 public type codes}.html`
- Modify: `crossroads-v2/build/academy-merged/{20 public type codes}.md`

**Interfaces:**
- Consumes: `summary_for(code)` and `replace_where_section(code, text)` from Task 1.
- Produces: `reconcile_file(code, path)` and synchronized canonical, merged and HTML sources.

- [ ] **Step 1: Add failing source assertions**

```python
from pathlib import Path
from reconcile_academy_ranges import EXPECTED, summary_for

class SourceTests(unittest.TestCase):
    def test_sources_have_range_summaries_and_no_retired_exclusions(self):
        root = Path(__file__).resolve().parents[2]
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
```

Run: `python -B research/type-checks/test_academy_range_reconciliation.py`
Expected: FAIL on the first academy source with an old route-count paragraph.

- [ ] **Step 2: Add exact replacements and source reconciliation**

Add these exact mappings and `reconcile_file`:

```python
HEADINGS = {
    "### All A340-600 routes": "### Selected A340-600 routes",
    "### Every Mustang route": "### Selected Mustang routes",
    "### Every Citation X route": "### Selected Citation X routes",
    "### Every M500 route": "### Selected M500 routes",
    "### All ten pairs": "### Selected cargo route pairs",
}
REPLACEMENTS = {
    "A346": {
        "Weights are Airbus figures for two common weight variants; individual aircraft differ. The A340 never flies to our mountain airports, and every runway on its network is at least 9,510 ft long.":
            "Weights are Airbus figures for two common weight variants; individual aircraft differ. Route eligibility uses planning range only; evaluate runway length, elevation and aircraft performance for every leg.",
        "- Long runways only. You will not find the A340 at Van Nuys, Luton or St Maarten, and never at Teterboro, which has a 100,000 lb weight limit.":
            "- Runway performance is a planning check, not a route allow-list restriction. Review Teterboro's 100,000 lb weight limit and the performance for every other field before booking.",
        "Coast to coast, and the only A340 pair that does not touch KIND (use Jumpseat to get to Hartford). Bradley's 9,510 ft runway is the shortest on the A340 network, so run the takeoff performance properly.":
            "Coast to coast on a long-range executive leg. Bradley's 9,510 ft runway requires takeoff-performance planning.",
    },
    "A306": {
        "| Runway | Every A300F airport on our network has a runway of at least 10,520 ft. Oakland is the shortest |":
            "| Runway | Route eligibility uses planning range only. Evaluate field length, elevation and aircraft performance for every leg |",
    },
    "A388": {
        "Paris's business-aviation airport and home of the Paris Air Show, with the shortest runway on the A380 network (9,843 ft).":
            "Paris's business-aviation airport and home of the Paris Air Show, with a 9,843 ft runway at Le Bourget.",
    },
    "B752": {
        "| Runway | We plan 757 routes only to runways of 7,000 ft or longer. The shortest on the network is 8,001 ft (Van Nuys, KVNY) |":
            "| Runway | Route eligibility uses planning range only. Van Nuys has an 8,001 ft runway; use takeoff and landing performance for every field |",
        "A big jet into a busy Los Angeles business-aviation field, on the shortest runway in the 757 network (8,001 ft).":
            "A big jet into a busy Los Angeles business-aviation field with an 8,001 ft runway at Van Nuys.",
    },
    "B77L": {
        "| Runway | We plan 777F routes only to runways of 10,000 ft or longer. The shortest on the network is London Stansted (EGSS) at 10,003 ft |":
            "| Runway | Route eligibility uses planning range only. London Stansted has a 10,003 ft runway; use takeoff and landing performance for every field |",
        "The shortest runway in the 777F network (10,003 ft) at the end of an ocean crossing, in busy London airspace.":
            "A 10,003 ft runway at Stansted at the end of an ocean crossing, in busy London airspace.",
    },
    "BCS3": {
        "| Runway | We plan A220 routes only to runways of 6,500 ft or longer. The shortest on the network is 6,701 ft (State College, KUNV). Never Teterboro, which has a 100,000 lb weight limit |":
            "| Runway | Route eligibility uses planning range only. State College has a 6,701 ft runway. Review Teterboro's 100,000 lb weight limit and performance for every field |",
        "College game day into the shortest A220 runway on the network, 6,701 ft.":
            "College game day into State College's 6,701 ft runway.",
    },
    "C680": {
        "| Runway | We schedule it only onto runways of 4,000 ft or longer. The shortest on any of its routes is 4,897 ft at McClellan-Palomar (KCRQ) |":
            "| Runway | Route eligibility uses planning range only. McClellan-Palomar has a 4,897 ft runway; use takeoff and landing performance for every field |",
        "The shortest runway on the Sovereign's network: 4,897 ft on a mesa above Carlsbad.":
            "Palomar's 4,897 ft runway on a mesa above Carlsbad.",
    },
    "C750": {
        "5,504 ft of runway: the shortest on the type's network and right at our minimum.":
            "Martha's Vineyard has a 5,504 ft runway.",
    },
    "E190": {
        "| Runway | We plan E190 routes only to runways of 6,500 ft or longer. The shortest on the network is 6,701 ft (State College, KUNV) |":
            "| Runway | Route eligibility uses planning range only. State College has a 6,701 ft runway; use takeoff and landing performance for every field |",
        "College game day into the shortest E190 runway on the network, 6,701 ft.":
            "College game day into State College's 6,701 ft runway.",
    },
    "E55P": {
        "| Runway | Minimum 3,400 ft (house rule). The shortest Phenom runway in our network is Santa Monica (KSMO), 3,500 ft |":
            "| Runway | Minimum 3,400 ft (house planning guidance). Santa Monica has a 3,500 ft runway; route eligibility itself uses planning range only |",
    },
    "MD11": {
        "The runway is the shortest on the MD-11F network, 10,003 ft.":
            "Stansted's runway is 10,003 ft.",
    },
    "P46T": {
        "| Runway | Minimum 3,500 ft (house rule); no mountain airports. Shortest M500 runway on our network: Santa Monica (KSMO), 3,500 ft |":
            "| Runway | Minimum 3,500 ft (house planning guidance). Santa Monica has a 3,500 ft runway; route eligibility itself uses planning range only |",
        "The only international M500 pair, mostly over water: fly it high and know where land is":
            "An over-water selected route: fly it high and know where land is",
    },
    "PRM1": {
        "| Runway | Takeoff field length 3,792 ft (maximum weight, sea level, 15 degrees C) and landing distance 3,170 ft. Crossroads schedules the Premier only onto runways of 4,000 ft or longer |":
            "| Runway | Takeoff field length 3,792 ft (maximum weight, sea level, 15 degrees C) and landing distance 3,170 ft. Route eligibility uses planning range only; use the performance for every field |",
        "Leaves from the shortest runway in the Premier's network, so the takeoff weight needs thought":
            "Leaves from Palomar's 4,897 ft runway, so the takeoff weight needs thought",
    },
}

def reconcile_file(code, path):
    text = path.read_text(encoding="utf-8")
    updated = replace_where_section(code, text)
    for old, new in HEADINGS.items():
        updated = updated.replace(old, new)
    for old, new in REPLACEMENTS.get(code, {}).items():
        if old not in updated:
            raise RuntimeError(f"{code}: expected source text not found in {path}: {old[:100]}")
        updated = updated.replace(old, new)
    if code == "M600":
        updated = updated.replace("(v2 plan)", "(within planning range)")
    path.write_text(updated, encoding="utf-8")
    return updated
```

For each public code, apply `reconcile_file` to both `crossroads-v2/academy/{code}.md` and `crossroads-v2/build/academy-merged/{code}.md`. Regenerate HTML with the existing `md2html` converter:

```python
import sys
sys.path.insert(0, str(ROOT / "crossroads-v2" / "build" / "pages" / "tools"))
import md2html

for code in EXPECTED:
    source = ROOT / "crossroads-v2" / "academy" / f"{code}.md"
    text = source.read_text(encoding="utf-8")
    title = text.splitlines()[0].removeprefix("# ").strip()
    html = f"<p>{title}</p>" + md2html.convert(text)
    (ROOT / "crossroads-v2" / "academy" / f"{code}.html").write_text(html, encoding="utf-8")
```

- [ ] **Step 3: Run source and Stage B tests**

Run: `python -B research/type-checks/test_academy_range_reconciliation.py`
Expected: `Ran 2 tests ... OK`.

Run: `python -B crossroads-v2/build/additive/coach/tests/test_stage_b_publication.py`
Expected: `Ran 2 tests ... OK`, with canonical and merged sources byte-identical.

- [ ] **Step 4: Commit the reconciled sources**

```bash
git add research/type-checks crossroads-v2/academy crossroads-v2/build/academy-merged
git commit -m "Reconcile academy wording with range-only route eligibility"
```

---

### Task 3: Regenerate public data and run full verification

**Files:**
- Modify: `site-publish/crossroads-site/site/src/academy-data.ts`
- Modify: `site-publish/crossroads-site/site/src/academy.test.tsx`

**Interfaces:**
- Consumes: the synchronized canonical Markdown from Task 2.
- Produces: `ACADEMY_TYPES` with verified range summaries and regression coverage.

- [ ] **Step 1: Add the failing public-data regression test**

Append to `academy.test.tsx`:

```tsx
it("uses verified range summaries and removes retired route restrictions", () => {
  const expected: Record<string, [number, number]> = {
    P46T: [800, 158], M600: [1100, 214], C510: [950, 190], PRM1: [1150, 227],
    LJ35: [1700, 300], E55P: [1950, 304], H25B: [2300, 308], C680: [2400, 308],
    C750: [2900, 316], C700: [3300, 322], GLF6: [6500, 374], GA7C: [7000, 374],
    BCS3: [3000, 318], A346: [7000, 374], A388: [7500, 374], E190: [1900, 304],
    B752: [3500, 332], A306: [2400, 308], MD11: [4000, 356], B77L: [4800, 364],
  };
  const retired = ["never flies to our mountain airports", "no mountain airports", "never Teterboro", "only to runways", "only onto runways", "only airliner", "own hop", "own pair", "v2 network plan"];
  expect(Object.keys(expected).sort()).toEqual([...EXPECTED].sort());
  for (const entry of ACADEMY_TYPES) {
    const [range, count] = expected[entry.code]!;
    expect(entry.body).toContain(`planning range of ${range.toLocaleString("en-US")} nm`);
    expect(entry.body).toContain(`eligible on ${count} of the 374 live routes`);
    expect(entry.body).toContain("no role, base, runway or passenger/cargo filter");
    for (const phrase of retired) expect(entry.body).not.toContain(phrase);
  }
});
```

Run: `npx vitest run src/academy.test.tsx`
Expected: FAIL on the first old route-count paragraph.

- [ ] **Step 2: Regenerate typed academy data**

Run: `python -B site-publish/crossroads-site/build_site_academy.py`
Expected: `Wrote 20 public academy entries to .../site/src/academy-data.ts`.

Run: `npx vitest run src/academy.test.tsx`
Expected: all academy tests pass, including the existing four procedure checks.

- [ ] **Step 3: Run complete verification**

From `site-publish/crossroads-site/sync`:

```bash
python -B -m unittest discover -s tests -t .
```

Expected: 143 tests pass, 8 skipped.

From `site-publish/crossroads-site/site`:

```bash
npm test
npm run build
```

Expected: 245 JavaScript tests pass and the production build succeeds.

Run: `python -B crossroads-v2/build/additive/coaching/tools/check_coaching.py`
Expected: 0 errors.

- [ ] **Step 4: Commit public data and tests**

```bash
git add site/src/academy-data.ts site/src/academy.test.tsx
git commit -m "Publish verified academy range summaries"
```

---

### Task 4: Publish and verify rendered academy pages

**Files:**
- Review: all files changed by Tasks 1–3.

- [ ] **Step 1: Review the complete change**

Run: `git diff --check HEAD~4..HEAD`
Expected: no whitespace errors.

Run: `git status --short`
Expected: no output; the working tree is clean.

- [ ] **Step 2: Publish through a PR**

Upload the changed source, generated data, tests, plan and design files to `shots/v2-expedite` without altering historical route imports. Create a PR titled `Reconcile academy wording with range-only eligibility`. Require both GitHub checks to pass, then merge.

- [ ] **Step 3: Verify deployment**

Wait for `Sync vAMSYS and deploy site` to complete successfully. Download `https://flycrossroads.com/data/snapshot.json` and compare its 320 route allow-lists with the tested snapshot: expected 0 mismatches and 22 public fleet types.

- [ ] **Step 4: Verify rendered academy content**

Render these public pages and confirm the exact range summaries and no retired exclusions:

- `https://flycrossroads.com/#/academy/P46T` — 800 nm, 158 routes;
- `https://flycrossroads.com/#/academy/PRM1` — 1,150 nm, 227 routes;
- `https://flycrossroads.com/#/academy/A346` — 7,000 nm, 374 routes;
- `https://flycrossroads.com/#/academy/MD11` — 4,000 nm, 356 routes.

Also verify `https://flycrossroads.com/#/academy/E55P` still contains `Autopilot on at 600 ft above the ground`, and the live Flight Coach ZIP retains SHA-256 `347e4668d558c0edeffb3f852ede0dd81ba5848d2f540843a9ba53a009ed545b`.
