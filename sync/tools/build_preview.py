"""Build crossroads_sync/preview_raw.json: the Crossroads v2 schedule from the public route file.

The preview is what the public site shows until live vAMSYS data is connected, and what live mode falls
back to when vAMSYS fails. It holds the airports, fleets, aircraft, hub, ranks and routes of the v2 route
file (../../vamsys-data/v2/routes-v2.csv, type codes only, no Orwell IDs). Whether that file has been read
back from vAMSYS is site.config.json schedule_status. No live flights, statistics or PIREPs: those only
ever come from vAMSYS.

While site.config.json features.glex is false, the Global 6000 is left out of the fleet and every route.

Charter-board charters and their empty legs come from ../../vamsys-data/v2/charters-v2.csv when it exists:
only rows that have been read back from vAMSYS are ever written there. They go into the preview as tagged
routes, so the sync lists them as charters with the same look-ahead window it applies to live data.

    python -B tools/build_preview.py
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT.parent / "vamsys-data"
CONFIG = ROOT.parent / "site.config.json"
# One file, one row per route, generated privately from the v2 build and compared with the vAMSYS route
# export before schedule_status becomes "entered". Fleet IDs are type-code tokens: FLEET, a colon and the type code, in braces.
ROUTES_CSV = DATA / "v2" / "routes-v2.csv"
FLEET_TOKEN = re.compile(r"^[{]FLEET:([A-Z0-9]{2,4})[}]$")
# Charter-board routes belong in their own file (charters-v2.csv), never in the route file.
CHARTER_TAGS = {"charter-board", "empty-leg"}
CHARTERS_CSV = DATA / "v2" / "charters-v2.csv"
# The public-safe columns of the charter file, exactly: no route ID, no internal remarks, no pilot data.
CHARTER_COLUMNS = ["Callsign", "Flight Number", "Departure Airport (ICAO/IATA)", "Arrival Airport (ICAO/IATA)", "Type",
                   "Types", "Start Date", "End Date", "Departure Time (HH:MM)", "Distance (NM)", "Tags", "Remarks"]
MAX_REMARK = 200
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
HHMM = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2}:[0-9]{2})?$")
OUT = ROOT / "crossroads_sync" / "preview_raw.json"

AIRPORTS = [  # icao, iata, name, country, lat, lon, base
    ("KIND", "IND", "Indianapolis International", "United States", 39.7173, -86.2944, True),
    ("KTYQ", None, "Indianapolis Executive", "United States", 40.0306, -86.2514, True),
    ("KTEB", "TEB", "Teterboro", "United States", 40.8501, -74.0608, False),
    ("KHPN", "HPN", "Westchester County (White Plains)", "United States", 41.0670, -73.7076, False),
    ("KASE", "ASE", "Aspen/Pitkin County", "United States", 39.2232, -106.8688, False),
    ("KAPF", "APF", "Naples Municipal", "United States", 26.1526, -81.7753, False),
    ("KSDL", "SCF", "Scottsdale", "United States", 33.6229, -111.9105, False),
    ("KLAS", "LAS", "Las Vegas Harry Reid International", "United States", 36.0840, -115.1537, False),
    ("KDAL", "DAL", "Dallas Love Field", "United States", 32.8471, -96.8518, False),
    ("KMDW", "MDW", "Chicago Midway", "United States", 41.7868, -87.7522, False),
    ("KBNA", "BNA", "Nashville International", "United States", 36.1245, -86.6782, False),
    ("KEYW", "EYW", "Key West International", "United States", 24.5561, -81.7596, False),
    ("KMCO", "MCO", "Orlando International", "United States", 28.4294, -81.3090, False),
    ("KBOS", "BOS", "Boston Logan International", "United States", 42.3656, -71.0096, False),
    ("KLAX", "LAX", "Los Angeles International", "United States", 33.9416, -118.4085, False),
    ("EGGW", "LTN", "London Luton", "United Kingdom", 51.8747, -0.3683, False),
    ("LFPB", "LBG", "Paris Le Bourget", "France", 48.9694, 2.4414, False),
    ("MMSD", "SJD", "Los Cabos International", "Mexico", 23.1518, -109.7215, False),
    ("TNCM", "SXM", "Princess Juliana (St Maarten)", "Sint Maarten", 18.0410, -63.1089, False),
    ("KMIA", "MIA", "Miami International", "United States", 25.7959, -80.2870, False),
    ("KONT", "ONT", "Ontario International", "United States", 34.0560, -117.6012, False),
    ("PANC", "ANC", "Ted Stevens Anchorage International", "United States", 61.1743, -149.9962, False),
    ("EDDP", "LEJ", "Leipzig/Halle", "Germany", 51.4239, 12.2364, False),
    # Added with routes 5 (KBDL) and 7 (network expansion). Coordinates from OurAirports (public domain).
    ("CYYZ", "YYZ", "Toronto Pearson International", "Canada", 43.6759, -79.6294, False),
    ("EGLF", "FAB", "Farnborough", "United Kingdom", 51.2758, -0.7763, False),
    ("EGSS", "STN", "London Stansted", "United Kingdom", 51.8850, 0.2350, False),
    ("KACK", "ACK", "Nantucket Memorial", "United States", 41.2531, -70.0602, False),
    ("KAGC", "AGC", "Allegheny County (Pittsburgh)", "United States", 40.3544, -79.9302, False),
    ("KAPA", "APA", "Centennial (Denver)", "United States", 39.5701, -104.8490, False),
    ("KAUS", "AUS", "Austin-Bergstrom International", "United States", 30.1975, -97.6620, False),
    ("KBCT", "BCT", "Boca Raton", "United States", 26.3785, -80.1077, False),
    ("KBDL", "BDL", "Bradley International (Hartford)", "United States", 41.9386, -72.6880, False),
    ("KBED", "BED", "Hanscom Field (Bedford)", "United States", 42.4700, -71.2890, False),
    ("KCHS", "CHS", "Charleston International", "United States", 32.8962, -80.0382, False),
    ("KCLT", "CLT", "Charlotte Douglas International", "United States", 35.2140, -80.9431, False),
    ("KCMH", "CMH", "John Glenn Columbus International", "United States", 39.9980, -82.8919, False),
    ("KDEN", "DEN", "Denver International", "United States", 39.8600, -104.6738, False),
    ("KDTS", "DSI", "Destin Executive", "United States", 30.4001, -86.4715, False),
    ("KDTW", "DTW", "Detroit Metropolitan Wayne County", "United States", 42.2138, -83.3538, False),
    ("KEGE", "EGE", "Eagle County Regional (Vail)", "United States", 39.6426, -106.9180, False),
    ("KEWR", "EWR", "Newark Liberty International", "United States", 40.6894, -74.1705, False),
    ("KHOU", "HOU", "Houston William P. Hobby", "United States", 29.6453, -95.2768, False),
    ("KIAD", "IAD", "Washington Dulles International", "United States", 38.9445, -77.4558, False),
    ("KIAH", "IAH", "Houston George Bush Intercontinental", "United States", 29.9844, -95.3414, False),
    ("KJAX", "JAX", "Jacksonville International", "United States", 30.4925, -81.6878, False),
    ("KMEM", "MEM", "Memphis International", "United States", 35.0438, -89.9763, False),
    ("KMKC", "MKC", "Charles B. Wheeler Downtown (Kansas City)", "United States", 39.1232, -94.5928, False),
    ("KMSP", "MSP", "Minneapolis-St Paul International", "United States", 44.8801, -93.2217, False),
    ("KMYR", "MYR", "Myrtle Beach International", "United States", 33.6797, -78.9283, False),
    ("KOAK", "OAK", "Oakland International", "United States", 37.7201, -122.2212, False),
    ("KOSU", "OSU", "Ohio State University (Columbus)", "United States", 40.0798, -83.0730, False),
    ("KPDK", "PDK", "DeKalb-Peachtree (Atlanta)", "United States", 33.8763, -84.3021, False),
    ("KPHX", "PHX", "Phoenix Sky Harbor International", "United States", 33.4353, -112.0059, False),
    ("KPTK", "PTK", "Oakland County International (Pontiac)", "United States", 42.6655, -83.4201, False),
    ("KSDF", "SDF", "Louisville Muhammad Ali International", "United States", 38.1706, -85.7351, False),
    ("KSEA", "SEA", "Seattle-Tacoma International", "United States", 47.4479, -122.3103, False),
    ("KSJC", "SJC", "San Jose Mineta International", "United States", 37.3625, -121.9292, False),
    ("KSUS", "SUS", "Spirit of St. Louis", "United States", 38.6621, -90.6520, False),
    ("KTPA", "TPA", "Tampa International", "United States", 27.9755, -82.5332, False),
    ("KVNY", "VNY", "Van Nuys", "United States", 34.2098, -118.4900, False),
    ("LFMN", "NCE", "Nice Cote d'Azur", "France", 43.6584, 7.2159, False),
    ("LSGG", "GVA", "Geneva", "Switzerland", 46.2381, 6.1090, False),
    ("MMUN", "CUN", "Cancun International", "Mexico", 21.0408, -86.8735, False),
    ("TXKF", "BDA", "Bermuda L.F. Wade International", "Bermuda", 32.3638, -64.6782, False),
    # Update 8: the 8 airports from update 7 that do exist in Orwell, plus the 39 added in round 8.
    # Coordinates from OurAirports (public domain).
    ("EBLG", "LGG", "Liege", "Belgium", 50.6386, 5.4439, False),
    ("EDDM", "MUC", "Munich", "Germany", 48.3538, 11.7861, False),
    ("EGLC", "LCY", "London City", "United Kingdom", 51.5053, 0.0553, False),
    ("EINN", "SNN", "Shannon", "Ireland", 52.7020, -8.9248, False),
    ("KADS", "ADS", "Addison (Dallas)", "United States", 32.9686, -96.8364, False),
    ("KAFW", "AFW", "Fort Worth Alliance", "United States", 32.9904, -97.3195, False),
    ("KBFI", "BFI", "King County International (Boeing Field)", "United States", 47.5270, -122.2999, False),
    ("KBKL", "BKL", "Burke Lakefront", "United States", 41.5175, -81.6833, False),
    ("KBZN", "BZN", "Bozeman Yellowstone International", "United States", 45.7789, -111.1537, False),
    ("KCMI", "CMI", "University of Illinois Willard", "United States", 40.0398, -88.2762, False),
    ("KCRQ", "CLD", "McClellan-Palomar (Carlsbad)", "United States", 33.1283, -117.2800, False),
    ("KFRG", "FRG", "Republic (Farmingdale)", "United States", 40.7286, -73.4143, False),
    ("KHDN", "HDN", "Yampa Valley (Steamboat Springs)", "United States", 40.4812, -107.2180, False),
    ("KHXD", "HHH", "Hilton Head", "United States", 32.2244, -80.6975, False),
    ("KJAC", "JAC", "Jackson Hole", "United States", 43.6073, -110.7380, False),
    ("KLNK", "LNK", "Lincoln (Nebraska)", "United States", 40.8449, -96.7618, False),
    ("KMMU", "MMU", "Morristown Municipal", "United States", 40.7991, -74.4149, False),
    ("KMSN", "MSN", "Dane County Regional (Madison)", "United States", 43.1399, -89.3375, False),
    ("KMSY", "MSY", "Louis Armstrong New Orleans International", "United States", 29.9934, -90.2647, False),
    ("KMTJ", "MTJ", "Montrose Regional", "United States", 38.5098, -107.8940, False),
    ("KOPF", "OPF", "Miami-Opa Locka Executive", "United States", 25.9070, -80.2784, False),
    ("KPDX", "PDX", "Portland International", "United States", 45.5887, -122.5980, False),
    ("KPHL", "PHL", "Philadelphia International", "United States", 39.8719, -75.2411, False),
    ("KPVD", "PVD", "Rhode Island T. F. Green International", "United States", 41.7250, -71.4257, False),
    ("KPWM", "PWM", "Portland International Jetport", "United States", 43.6462, -70.3093, False),
    ("KRNO", "RNO", "Reno Tahoe International", "United States", 39.4991, -119.7680, False),
    ("KSAT", "SAT", "San Antonio International", "United States", 29.5337, -98.4698, False),
    ("KSLC", "SLC", "Salt Lake City International", "United States", 40.7889, -111.9799, False),
    ("KSMO", "SMO", "Santa Monica Municipal", "United States", 34.0158, -118.4510, False),
    ("KSNA", "SNA", "John Wayne Orange County International", "United States", 33.6751, -117.8693, False),
    ("KSRQ", "SRQ", "Sarasota Bradenton International", "United States", 27.3946, -82.5544, False),
    ("KSTL", "STL", "St. Louis Lambert International", "United States", 38.7487, -90.3700, False),
    ("KSUN", "SUN", "Friedman Memorial (Sun Valley)", "United States", 43.5044, -114.2960, False),
    ("KTMB", "TMB", "Miami Executive", "United States", 25.6479, -80.4328, False),
    ("KTRK", "TKF", "Truckee Tahoe", "United States", 39.3186, -120.1406, False),
    ("KUNV", "SCE", "State College Regional", "United States", 40.8494, -77.8485, False),
    ("LEMD", "MAD", "Madrid-Barajas Adolfo Suarez", "Spain", 40.4934, -3.5722, False),
    ("LIML", "LIN", "Milano Linate", "Italy", 45.4451, 9.2767, False),
    ("LSZH", "ZRH", "Zurich", "Switzerland", 47.4581, 8.5481, False),
    ("MBPV", "PLS", "Providenciales International", "Turks and Caicos Islands", 21.7737, -72.2683, False),
    ("MDPC", "PUJ", "Punta Cana International", "Dominican Republic", 18.5671, -68.3646, False),
    ("MKJS", "MBJ", "Sangster International", "Jamaica", 18.5034, -77.9132, False),
    ("MMMX", "MEX", "Mexico City Benito Juarez International", "Mexico", 19.4358, -99.0703, False),
    ("MYNN", "NAS", "Lynden Pindling International", "Bahamas", 25.0390, -77.4662, False),
    ("PHNL", "HNL", "Daniel K. Inouye International", "United States", 21.3184, -157.9257, False),
    ("TIST", "STT", "Cyril E. King", "U.S. Virgin Islands", 18.3371, -64.9773, False),
    ("TJSJ", "SJU", "Luis Munoz Marin International", "Puerto Rico", 18.4394, -66.0018, False),
    # Update 11.
    ("KMVY", "MVY", "Martha's Vineyard", "United States", 41.3931, -70.6143, False),
    # Round 13. IATA code and coordinates from OurAirports (public domain).
    ("KBAF", "BAF", "Westfield-Barnes Regional", "United States", 42.1578, -72.7156, False),
    # Round m5 (KIND-KDFW legs). Published airport reference point, rounded; UNVERIFIED until the
    # OurAirports data is fetched (KDFW has no runway rows yet, which the crew briefings tolerate).
    ("KDFW", "DFW", "Dallas/Fort Worth International", "United States", 32.8968, -97.0380, False),
    # v2 network: the 19 airports of the new routes (no route in the route file uses them yet, so the
    # snapshot does not list them). Coordinates from the OurAirports copy of 11 November 2026 (public
    # domain), UNVERIFIED against the vAMSYS airport lookup until the route export is compared; no runway
    # rows yet, which the crew briefings tolerate.
    ("EKCH", "CPH", "Copenhagen Kastrup", "Denmark", 55.6179, 12.6560, False),
    ("HECA", "CAI", "Cairo International", "Egypt", 30.1115, 31.3967, False),
    ("KAGS", "AGS", "Augusta Regional (Bush Field)", "United States", 33.3699, -81.9645, False),
    ("KATL", "ATL", "Atlanta Hartsfield-Jackson International", "United States", 33.6367, -84.4281, False),
    ("KCLE", "CLE", "Cleveland Hopkins International", "United States", 41.4117, -81.8498, False),
    ("KMKE", "MKE", "Milwaukee Mitchell International", "United States", 42.9472, -87.8966, False),
    ("LEPA", "PMI", "Palma de Mallorca", "Spain", 39.5517, 2.7388, False),
    ("LGAV", "ATH", "Athens International", "Greece", 37.9364, 23.9445, False),
    ("LIRA", "CIA", "Rome Ciampino", "Italy", 41.7988, 12.5953, False),
    ("LLBG", "TLV", "Tel Aviv Ben Gurion", "Israel", 32.0114, 34.8867, False),
    ("LOWW", "VIE", "Vienna International", "Austria", 48.1103, 16.5697, False),
    ("LPPT", "LIS", "Lisbon Humberto Delgado", "Portugal", 38.7813, -9.1359, False),
    ("LSGS", "SIR", "Sion", "Switzerland", 46.2192, 7.3269, False),
    ("LTBA", "ISL", "Istanbul Ataturk", "Turkey", 40.9719, 28.8237, False),
    ("OJAI", "AMM", "Amman Queen Alia International", "Jordan", 31.7226, 35.9932, False),
    ("OMDW", "DWC", "Dubai Al Maktoum International", "United Arab Emirates", 24.8962, 55.1624, False),
    ("RJTT", "HND", "Tokyo Haneda", "Japan", 35.5497, 139.7870, False),
    ("RKSS", "GMP", "Seoul Gimpo International", "South Korea", 37.5583, 126.7910, False),
    ("VHHH", "HKG", "Hong Kong International", "Hong Kong", 22.3118, 113.9149, False),
]

FLEETS = [  # seq, code, name, type, max_pax, max_cargo, unit, registrations, cruise_kt
    # KTYQ types, then KIND types, in the order of the v2 fleet spec. Capacities as specified in the v2
    # fleet spec (the 22 v1 types as their v1 Orwell fleet forms read on 17 Nov 2026).
    (1, "C510", "Cessna Citation Mustang", "pax", 4, None, "lbs", ["N510CR"], 340),
    (2, "PRM1", "Beechcraft Premier IA", "pax", 6, None, "lbs", ["N390CR"], 450),
    (3, "LJ35", "Learjet 35A", "pax", 8, None, "lbs", ["N35CR"], 440),
    (4, "C25C", "Cessna Citation CJ4", "pax", 9, None, "lbs", ["N525CR"], 430),
    (5, "E55P", "Embraer Phenom 300E", "pax", 7, None, "lbs", ["N300CR"], 450),
    (6, "H25B", "Hawker 800XP", "pax", 8, None, "lbs", ["N800CR"], 430),
    (7, "C680", "Cessna Citation Sovereign+", "pax", 10, None, "lbs", ["N680CR"], 440),
    (8, "C750", "Cessna Citation X", "pax", 8, None, "lbs", ["N750CR"], 500),
    (9, "P46T", "Piper M500", "pax", 5, None, "lbs", ["N500CR"], 250),
    (10, "M600", "Piper M600", "pax", 5, None, "lbs", ["N600CR"], 260),
    (11, "C700", "Cessna Citation Longitude", "pax", 12, None, "lbs", ["N700CR"], 470),
    (12, "GLF6", "Gulfstream G650", "pax", 16, None, "lbs", ["N650CR"], 490),
    (13, "GA7C", "Gulfstream G700", "pax", 19, None, "lbs", ["N707CR"], 490),
    # The Global 6000: only while features.glex is true (its model gate).
    (14, "GLEX", "Bombardier Global 6000", "pax", 13, None, "lbs", ["N6KCR"], 480),
    (15, "BCS3", "Airbus A220-300 Executive", "pax", 48, None, "kg", ["N223CR"], 450),
    (16, "A346", "Airbus A340-600 Executive", "pax", 100, None, "kg", ["N346CR"], 480),
    (17, "A388", "Airbus A380-800 Executive", "pax", 150, None, "kg", ["N380CR"], 490),
    (18, "E175", "Embraer E175", "pax", 76, None, "lbs", ["N175CR"], 450),
    (19, "E190", "Embraer E190", "pax", 100, None, "lbs", ["N190CR"], 450),
    (20, "B752", "Boeing 757-200", "pax", 180, None, "lbs", ["N757CR"], 460),
    (21, "A306", "Airbus A300-600F", "cargo", None, 48000, "kg", ["N306CR"], 450),
    (22, "MD11", "McDonnell Douglas MD-11F", "cargo", None, 91000, "kg", ["N611CR"], 480),
    (23, "B77L", "Boeing 777F", "cargo", None, 102000, "kg", ["N777CR"], 490),
]

RANKS = [  # level, name, abbr, hours, pireps, honorary
    (1, "Cadet", "Cdt", 0, 0, False),
    (2, "First Officer", "FO", 10, 5, False),
    (3, "Captain", "CPT", 25, 15, False),
    (4, "Senior Captain", "SCPT", 75, 40, False),
    (5, "Charter Captain", "CCPT", 150, 80, False),
    (6, "Chief Pilot", "CP", 300, 150, False),
    # Honorary: awarded by hand, so the ladder still has six ranks.
    (7, "Staff Team", "Staff", None, None, True),
]


def great_circle_nm(a: tuple[float, float], b: tuple[float, float]) -> int:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return round(2 * 3440.065 * math.asin(math.sqrt(h)))


def flag(row: dict[str, str], column: str, path: Path) -> bool:
    """A TRUE/FALSE column of the route file. An empty cell is FALSE; anything else stops the build."""
    value = (row.get(column) or "").strip().upper()
    if value not in ("", "TRUE", "FALSE"):
        raise SystemExit(f"{path.name}: {row['Callsign']} has {column} {value!r}")
    return value == "TRUE"


def glex_enabled(config: Path = CONFIG) -> bool:
    """site.config.json features.glex, exactly true."""
    features = json.loads(config.read_text(encoding="utf-8")).get("features")
    return isinstance(features, dict) and features.get("glex") is True


def final_routes(path: Path | None = None) -> list[dict[str, str]]:
    """The rows of the route file. Each creates one route: no ID, no deletion, no duplicate callsign."""
    path = path or ROUTES_CSV
    seen: set[str] = set()
    rows = []
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            callsign = row["Callsign"]
            if (row.get("ID") or "").strip():
                raise SystemExit(f"{path.name}: {callsign} carries an Orwell route ID")
            if flag(row, "_delete", path):
                raise SystemExit(f"{path.name}: {callsign} deletes a route, which the preview does not mirror")
            if callsign in seen:
                raise SystemExit(f"{path.name}: {callsign} is listed twice")
            if CHARTER_TAGS & {t.strip() for t in (row.get("Tags") or "").split(",")}:
                raise SystemExit(f"{path.name}: {callsign} is a charter-board row; it belongs in charters-v2.csv")
            seen.add(callsign)
            row["Is Hidden"] = "TRUE" if flag(row, "Is Hidden", path) else "FALSE"
            rows.append(row)
    return rows


def fleet_codes(row: dict[str, str], path: Path, column: str = "Fleet IDs") -> list[str]:
    """Type codes from the type-code tokens. A bare number (an Orwell fleet ID) stops the build."""
    codes = []
    for token in (t.strip() for t in (row.get(column) or "").split(",") if t.strip()):
        match = FLEET_TOKEN.match(token)
        if not match:
            raise SystemExit(f"{path.name}: {row['Callsign']} has {token!r}; Orwell fleet IDs never go in the public route file")
        codes.append(match.group(1))
    return codes


def service_days(row: dict[str, str], path: Path) -> list[str]:
    """Service days as weekday names, Monday first, each once. The cell lists, comma-separated, names in
    any case ("monday, Tuesday"), digits 1 (Monday) to 7 (Sunday), or packed digits ("1357", as the
    route import files write them). Anything else stops the build."""
    names = {day.lower(): n for n, day in enumerate(DAYS)}
    found: set[int] = set()
    for item in (d.strip() for d in (row.get("Service Days") or "").split(",") if d.strip()):
        if item.lower() in names:
            found.add(names[item.lower()])
        elif all(c in "1234567" for c in item):
            found.update(int(c) - 1 for c in item)
        else:
            raise SystemExit(f"{path.name}: {row['Callsign']} has service day {item!r}")
    return [DAYS[n] for n in sorted(found)]


def checked(row: dict[str, str], column: str, pattern: re.Pattern[str], path: Path) -> str | None:
    value = (row.get(column) or "").strip()
    if value and not pattern.match(value):
        raise SystemExit(f"{path.name}: {row['Callsign']} has {column} {value!r}")
    return value or None


def build_raw(config: Path = CONFIG, routes_csv: Path | None = None, charters_csv: Path | None = None) -> dict:
    """The preview mirror, built from the route file. Nothing is written."""
    path = routes_csv or ROUTES_CSV
    glex = glex_enabled(config)
    fleets = [f for f in FLEETS if glex or f[1] != "GLEX"]
    airport_ids = {icao: i + 1 for i, (icao, *_rest) in enumerate(AIRPORTS)}
    coords = {icao: (lat, lon) for icao, _i, _n, _c, lat, lon, _b in AIRPORTS}
    seq = {code: n for n, code, *_rest in fleets}
    speeds = {code: kt for _n, code, *_rest, kt in fleets}
    raw = {
        "_note": "The Crossroads v2 schedule from the public route file; whether it has been read back from vAMSYS is site.config.json schedule_status. No live flights, statistics or PIREPs: those only ever come from vAMSYS.",
        "airports": [
            {"id": airport_ids[icao], "icao": icao, "iata": iata, "name": name, "base": base,
             "country": {"name": country}, "latitude": lat, "longitude": lon}
            for icao, iata, name, country, lat, lon, base in AIRPORTS
        ],
        "hubs": [{"id": 1, "name": "Indianapolis", "order": 1, "default": True, "pilots_count": None,
                  "airport_ids": [airport_ids["KIND"], airport_ids["KTYQ"]]}],
        "fleet": [
            {"id": n, "code": code, "name": name, "type": kind, "max_pax": pax, "max_cargo": cargo,
             "weight_unit": unit, "hide_in_phoenix": False, "image_url": None}
            for n, code, name, kind, pax, cargo, unit, _regs, _kt in fleets
        ],
        "aircraft_by_fleet": {str(n): [{"registration": r} for r in regs] for n, *_m, regs, _kt in fleets},
        "ranks": [
            {"id": level, "level": level, "name": name, "abbreviation": abbr, "honorary_rank": honorary,
             "hours": hours, "pireps": pireps, "points": 0, "regular_pilots_count": None, "description": None}
            for level, name, abbr, hours, pireps, honorary in RANKS
        ],
        "routes": [],
        "events": [],
        "flight_map": {"data": []},
        "pireps": [],
        "stats_all_time": None,
        "stats_30_days": None,
    }
    known = {code for _n, code, *_rest in FLEETS}
    for n, row in enumerate(final_routes(path), start=1):
        dep, arr = row["Departure Airport (ICAO/IATA)"], row["Arrival Airport (ICAO/IATA)"]
        if dep not in airport_ids or arr not in airport_ids:
            raise SystemExit(f"{path.name}: {row['Callsign']} uses an airport the preview does not list")
        codes = fleet_codes(row, path)
        unknown = set(codes) - known
        if unknown:
            raise SystemExit(f"{path.name}: {row['Callsign']} lists unknown type {sorted(unknown)}")
        flown = [c for c in codes if c in seq]
        if not flown:
            raise SystemExit(f"{path.name}: {row['Callsign']} has no fleet left once the Global 6000 is left out")
        distance = great_circle_nm(coords[dep], coords[arr])
        cruise = min(speeds[c] for c in flown)
        minutes = round(distance / cruise * 60 + 25)  # taxi, climb and descent allowance
        route = {
            "id": n, "type": row["Type"], "departure_id": airport_ids[dep], "arrival_id": airport_ids[arr],
            "callsign": row["Callsign"], "flight_number": row["Flight Number"], "flight_distance": distance,
            "flight_length": f"{minutes // 60:02d}:{minutes % 60:02d}:00", "fleet_ids": [seq[c] for c in flown],
            "tag": [t for t in (row.get("Tags") or "").split(",") if t], "service_days": service_days(row, path),
            "hidden": row["Is Hidden"] == "TRUE",
        }
        departure = checked(row, "Departure Time (HH:MM)", HHMM, path)
        if departure:
            route["departure_time"] = departure
        for column, key in (("Start Date", "start_date"), ("End Date", "end_date")):
            value = checked(row, column, DATE, path)
            if value:
                route[key] = value
        raw["routes"].append(route)
    for row in charter_rows(charters_csv or CHARTERS_CSV, {r["callsign"] for r in raw["routes"]}):
        dep, arr = row["Departure Airport (ICAO/IATA)"], row["Arrival Airport (ICAO/IATA)"]
        where = charters_csv or CHARTERS_CSV
        if dep not in airport_ids or arr not in airport_ids:
            raise SystemExit(f"{where.name}: {row['Callsign']} uses an airport the preview does not list")
        codes = fleet_codes(row, where, "Types")
        unknown = set(codes) - known
        if unknown:
            raise SystemExit(f"{where.name}: {row['Callsign']} lists unknown type {sorted(unknown)}")
        flown = [c for c in codes if c in seq]
        if not flown:
            raise SystemExit(f"{where.name}: {row['Callsign']} has no fleet left once the Global 6000 is left out")
        given = (row.get("Distance (NM)") or "").strip()
        if given and not given.isdigit():
            raise SystemExit(f"{where.name}: {row['Callsign']} has distance {given!r}")
        distance = int(given) if given else great_circle_nm(coords[dep], coords[arr])
        minutes = round(distance / min(speeds[c] for c in flown) * 60 + 25)
        charter = {
            "id": len(raw["routes"]) + 1, "type": (row.get("Type") or "").strip().lower(), "departure_id": airport_ids[dep],
            "arrival_id": airport_ids[arr], "callsign": row["Callsign"], "flight_number": row["Flight Number"],
            "flight_distance": distance, "flight_length": f"{minutes // 60:02d}:{minutes % 60:02d}:00",
            "fleet_ids": [seq[c] for c in flown], "tag": [t.strip() for t in row["Tags"].split(",") if t.strip()],
            "service_days": [], "hidden": False, "remarks": (row.get("Remarks") or "").strip(),
        }
        departure = checked(row, "Departure Time (HH:MM)", HHMM, where)
        if departure:
            charter["departure_time"] = departure
        for column, key in (("Start Date", "start_date"), ("End Date", "end_date")):
            value = checked(row, column, DATE, where)
            if value:
                charter[key] = value
        raw["routes"].append(charter)
    return raw


def charter_rows(path: Path, taken: set[str]) -> list[dict[str, str]]:
    """The read-back charter-board rows (spec: written only in the commit of their vAMSYS read-back). No
    file means no charters. Wrong columns, a row without a board tag, a long remark or a callsign the
    route file already uses stops the build."""
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != CHARTER_COLUMNS:
            raise SystemExit(f"{path.name}: the columns must be exactly {', '.join(CHARTER_COLUMNS)}")
        rows = list(reader)
    seen = set(taken)
    for row in rows:
        callsign = row["Callsign"]
        if callsign in seen:
            raise SystemExit(f"{path.name}: {callsign} is listed twice")
        seen.add(callsign)
        if not CHARTER_TAGS & {t.strip() for t in (row.get("Tags") or "").split(",")}:
            raise SystemExit(f"{path.name}: {callsign} has no charter-board or empty-leg tag")
        if len((row.get("Remarks") or "").strip()) > MAX_REMARK:
            raise SystemExit(f"{path.name}: {callsign} has a remark over {MAX_REMARK} characters")
    return rows


def main() -> None:
    raw = build_raw()
    OUT.write_text(json.dumps(raw, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT.name}: {len(raw['routes'])} routes, {len(raw['fleet'])} fleets, {len(raw['airports'])} airports")


if __name__ == "__main__":
    main()
