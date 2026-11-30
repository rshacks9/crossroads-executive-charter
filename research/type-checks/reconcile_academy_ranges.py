"""Reconcile academy route wording with the verified range-only eligibility data."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[4]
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
        "| Range | Planning range 2,400 nm. Our longest A300F leg is 1,675 nm (KIND-Oakland) |":
            "| Range | Planning range 2,400 nm. Check the current route list for the longest eligible leg |",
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
        "| Range | Planning range 3,500 nm. Our longest 757 leg is 1,653 nm (KIND-San Juan), so you will never run near the limit |":
            "| Range | Planning range 3,500 nm. Check the current route list for the longest eligible leg |",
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
        "| Range | Planning range 3,000 nm. Our longest A220 leg is 1,771 nm (KIND-St Maarten) |":
            "| Range | Planning range 3,000 nm. Check the current route list for the longest eligible leg |",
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
        "| Runway | House minimum 5,500 ft. The shortest runway on any Crossroads Citation X route is 5,504 ft (Martha's Vineyard, KMVY) |":
            "| Runway | House minimum 5,500 ft (planning guidance). Martha's Vineyard has a 5,504 ft runway; route eligibility itself uses planning range only |",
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
        "| Runway | Every MD-11F airport on our network has at least 10,000 ft of runway. The shortest is London Stansted (EGSS) at 10,003 ft |":
            "| Runway | Route eligibility uses planning range only. London Stansted has a 10,003 ft runway; use takeoff and landing performance for every field |",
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


def main():
    import sys
    sys.path.insert(0, str(ROOT / "crossroads-v2" / "build" / "pages" / "tools"))
    import md2html

    for code in sorted(EXPECTED):
        for folder in (ROOT / "crossroads-v2" / "academy", ROOT / "crossroads-v2" / "build" / "academy-merged"):
            reconcile_file(code, folder / f"{code}.md")
        source = ROOT / "crossroads-v2" / "academy" / f"{code}.md"
        text = source.read_text(encoding="utf-8")
        title = text.splitlines()[0].removeprefix("# ").strip()
        html = f"<p>{title}</p>" + md2html.convert(text)
        (ROOT / "crossroads-v2" / "academy" / f"{code}.html").write_text(html, encoding="utf-8")
        print(f"reconciled {code}")


if __name__ == "__main__":
    main()
