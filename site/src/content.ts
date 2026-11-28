// Editorial content for the public site: things vAMSYS does not hold (aircraft roles, planning
// figures, sample itineraries, SOPs, news). Everything numeric about the airline's activity still
// comes from snapshot.json; nothing here may claim members, statistics, awards or real-world status.

import type { FeatureKey } from "./data";
import { FUEL_RULE } from "./strings";

/** The label on a flight that site.config.json lists under automation_flights. */
export const AUTOMATION_LABEL = "Flown by automation";
/** What the label stands for, read out with it: true of a flight in the air and of one that has landed. */
export const AUTOMATION_DETAIL = "one of the founder's own flights, flown with his automation tools and monitored by him";
/** The Live page says this whether or not a listed flight is in the air. */
export const AUTOMATION_DISCLOSURE = "Some of the founder's own flights are flown with his automation tools, which he monitors.";

/**
 * The types based at Indianapolis Executive (KTYQ): the light and mid-size jets that fly from it; the
 * Piper M500 turboprop, which flies the shorter KTYQ routes; and the Piper M600, listed there with the
 * Executive division although its only routes are its own hop between Westfield-Barnes (KBAF) and
 * Hartford (KBDL), CRX751/752. Everything else is based at KIND.
 */
export const KTYQ_TYPES = ["P46T", "M600", "C510", "PRM1", "C25C", "LJ35", "E55P", "H25B", "C680", "C750"] as const;

/** The two Piper turboprops based at KTYQ. Each gets its own sentence wherever the base rule is set out. */
export const KTYQ_TURBOPROPS: readonly string[] = ["P46T", "M600"];

/** The KTYQ jets: all KTYQ types but the turboprops. Copy that says which jets work from KTYQ means these. */
export const KTYQ_JETS: readonly string[] = KTYQ_TYPES.filter((code) => !KTYQ_TURBOPROPS.includes(code));

export function baseFor(code: string): "KTYQ" | "KIND" {
  return (KTYQ_TYPES as readonly string[]).includes(code) ? "KTYQ" : "KIND";
}

export interface FleetInfo {
  role: string;
  /** Crossroads planning range in nm, rounded and conservative (see the fleet page footnote). */
  range_nm: number;
  cruise_kt: number;
  blurb: string;
  livery?: { src: string; alt: string };
}

export const FLEET_INFO: Record<string, FleetInfo> = {
  P46T: {
    role: "Single-engine turboprop",
    range_nm: 800,
    cruise_kt: 250,
    blurb: "The smaller of our two Piper turboprops, flown single-pilot. It flies the shorter executive routes, up to about 800 nm, but not the mountain fields.",
  },
  M600: {
    role: "Single-engine turboprop",
    range_nm: 1100,
    cruise_kt: 260,
    blurb: "The larger of our two Piper turboprops, flown single-pilot. It flies the short hop between Westfield-Barnes and Bradley International at Hartford.",
  },
  C510: {
    role: "Entry light jet",
    range_nm: 950,
    cruise_kt: 340,
    blurb: "Four seats, simple systems and short hops to Chicago, Nashville and Louisville: a good way to learn the KTYQ routine.",
    livery: { src: "img/livery/c510.webp", alt: "Citation Mustang in the Crossroads livery: white with a charcoal and orange cheatline and the crossroads mark on the tail" },
  },
  PRM1: {
    role: "Light jet, single pilot",
    range_nm: 1150,
    cruise_kt: 450,
    blurb: "The Premier IA is quicker than the Mustang with a roomier cabin.",
  },
  C25C: {
    role: "Light jet workhorse",
    range_nm: 1800,
    cruise_kt: 430,
    blurb: "Modern avionics and enough legs for Aspen, Scottsdale and Van Nuys. It's the jet most of the KTYQ schedule is built around.",
  },
  LJ35: {
    role: "Classic fast light jet",
    range_nm: 1700,
    cruise_kt: 440,
    blurb: "Steam-era handling with a fast cruise. You hand-fly more of it, and you have to watch the numbers at hot-and-high airports.",
  },
  E55P: {
    role: "Light jet, long legs",
    range_nm: 1950,
    cruise_kt: 450,
    blurb: "The Phenom 300E is flown single-pilot, is comfortable on short runways and is on every light-jet route within its range, including the mountain fields and London City.",
  },
  H25B: {
    role: "Mid-size cabin",
    range_nm: 2300,
    cruise_kt: 430,
    blurb: "A stand-up cabin and transcontinental legs from KTYQ. The Hawker flies most light and mid-size executive routes.",
  },
  C680: {
    role: "Mid-size cabin, short-field",
    range_nm: 2400,
    cruise_kt: 440,
    blurb: "A mid-size cabin with the short-field manners of a much smaller jet, so Key West, Hilton Head and Palomar are on its list as well as the mountain fields. It flies almost every light and mid-size route from KTYQ.",
  },
  C750: {
    role: "High-speed mid-size",
    range_nm: 2900,
    cruise_kt: 500,
    blurb: "The fastest and largest jet we base at KTYQ.",
  },
  C700: {
    role: "Super-midsize",
    range_nm: 3300,
    cruise_kt: 470,
    blurb: "Nonstop coast to coast from KIND with a flat-floor cabin: Teterboro, Los Cabos and the Caribbean.",
  },
  GLF6: {
    role: "Ultra-long-range",
    range_nm: 6500,
    cruise_kt: 490,
    blurb: "It crosses the Atlantic to Luton, Farnborough, Le Bourget, Geneva and Nice, all nonstop from Indianapolis.",
  },
  GA7C: {
    role: "Flagship business jet",
    range_nm: 7000,
    cruise_kt: 490,
    blurb: "The longest-legged executive jet on the line, on the same long-range routes as the G650 with more cabin.",
  },
  BCS3: {
    role: "VIP airliner, 48 seats",
    range_nm: 3000,
    cruise_kt: 450,
    blurb: "An executive-configured A220 for delegations and private groups, and a regular on sports charters.",
  },
  A346: {
    role: "VIP widebody, 100 seats",
    range_nm: 7000,
    cruise_kt: 480,
    blurb: "Four engines and a 100-seat premium cabin for tours and long-range groups to Europe and the West Coast.",
  },
  A388: {
    role: "VIP flagship, 150 seats",
    range_nm: 7500,
    cruise_kt: 490,
    blurb: "A 150-seat executive A380 for the biggest charters: Las Vegas, Los Angeles, Houston, Le Bourget and Geneva.",
  },
  E175: {
    role: "Regional group charter",
    range_nm: 1500,
    cruise_kt: 450,
    blurb: "Seventy-six seats sized for teams and corporate groups on regional game-day trips.",
  },
  E190: {
    role: "Group and sports charter",
    range_nm: 1900,
    cruise_kt: 450,
    blurb: "One hundred seats with the range for Cancun and the West. The first Crossroads airliner livery is on the E190.",
    livery: { src: "img/livery/e190.webp", alt: "Embraer E190 in the Crossroads livery: white with a charcoal and orange cheatline and the crossroads mark on the tail" },
  },
  B752: {
    role: "Charter heavy lifter",
    range_nm: 3500,
    cruise_kt: 460,
    blurb: "One hundred and eighty seats and short-field performance. It flies almost all domestic sports and group legs.",
  },
  A306: {
    role: "Medium freighter",
    range_nm: 2400,
    cruise_kt: 450,
    blurb: "The ad-hoc freighter for domestic runs to Miami, Ontario, Newark and Oakland.",
  },
  MD11: {
    role: "Tri-jet freighter",
    range_nm: 4000,
    cruise_kt: 480,
    blurb: "A demanding tri-jet freighter for Anchorage, Leipzig and Stansted. Respect the landing.",
  },
  B77L: {
    role: "Long-haul freighter",
    range_nm: 4800,
    cruise_kt: 490,
    blurb: "The heaviest lift we fly, on every cargo route from Indianapolis to Alaska and Europe.",
  },
  GLEX: {
    role: "Long-range large cabin",
    range_nm: 5600,
    cruise_kt: 480,
    blurb: "Thirteen seats and the range to reach Europe nonstop from Indianapolis. The latest addition to the Crossroads line.",
  },
};

// ------------------------------------------------------------------ services

export interface ItineraryLeg {
  callsign: string;
  aircraft: string;
  note: string;
}

export interface Service {
  /** Must match a division name in site.config.json. */
  division: string;
  slug: string;
  headline: string;
  pitch: string;
  points: string[];
  itinerary: { title: string; legs: ItineraryLeg[] };
}

/**
 * Copy that names the Global 6000 next to the other large-cabin jets. The type is left out of the site's
 * data until features.glex is true, and so is every sentence here: withGlex returns the plain text until then.
 */
export const GLEX_WORDING: Readonly<Record<string, string>> = {
  "Longitude, G650 and G700 at KIND for coast-to-coast and transatlantic trips": "Longitude, G650, G700 and Global 6000 at KIND for coast-to-coast and transatlantic trips",
  "Longitude, G650, G700": "Longitude, G650, G700, Global 6000",
};

export function withGlex(text: string, glex: boolean): string {
  return glex ? GLEX_WORDING[text] ?? text : text;
}

export const SERVICES: Service[] = [
  {
    division: "Executive",
    slug: "executive",
    headline: "Executive: the light-jet heart of the airline",
    pitch: "Short-notice business flying from Indianapolis Executive, the way a Part 135 operator would run it: light jets, short taxis and a schedule built around meetings.",
    points: [
      // No count of types: the fleet page counts them once the fleet has read back from vAMSYS.
      "Light and mid-size jets at KTYQ, from the Mustang to the Citation\u00a0X",
      "Longitude, G650 and G700 at KIND for coast-to-coast and transatlantic trips",
      "The Piper M500 turboprop on the shorter executive routes, up to about 800 nm",
      "The Piper M600 turboprop on its own hop between Westfield-Barnes and Hartford",
      "Ski fields (Aspen, Vail) are off-limits to the Mustang, the Premier and the M500",
      "Short hops under an hour for when you have one evening to fly",
    ],
    itinerary: {
      title: "Sample week: a client meeting in New Jersey and a ski weekend",
      legs: [
        { callsign: "CRX101", aircraft: "C25C", note: "Monday 07:30 out of KTYQ, wheels down at Teterboro for a midtown lunch." },
        { callsign: "CRX102", aircraft: "C25C", note: "Same-day return. Home for dinner." },
        { callsign: "CRX107", aircraft: "C750", note: "Friday: the Citation X to Aspen. Brief the mountain arrival and run the numbers for a hot-and-high departure." },
        { callsign: "CRX108", aircraft: "C750", note: "Sunday afternoon back to Indianapolis Executive." },
      ],
    },
  },
  {
    division: "Executive Charter",
    slug: "executive-charter",
    headline: "Executive Charter: VIP airliners",
    pitch: "When the group outgrows a business jet. Executive-configured Airbus aircraft fly delegations, tours and private parties from Indianapolis International.",
    points: [
      "A220-300 with 48 seats, A340-600 with 100 and A380 with 150",
      "Long-range legs to Le Bourget, Geneva, Zurich and Los Cabos",
      "Business-jet flexibility, airliner procedures: full SimBrief OFPs and cost index",
      "Shares the KIND ramp with the Gulfstreams and freighters",
    ],
    itinerary: {
      title: "Sample trip: a 150-seat delegation to Paris",
      legs: [
        { callsign: "CRX503", aircraft: "A388", note: "Overnight A380 departure from KIND, North Atlantic Track to Le Bourget." },
        { callsign: "CRX504", aircraft: "A388", note: "Westbound return after the show. Expect a headwind and plan fuel for it." },
      ],
    },
  },
  {
    division: "Group & Sports Charter",
    slug: "group-sports",
    headline: "Group & Sports Charter: teams, tours and incentive trips",
    pitch: "Indianapolis is a sports town. Our E-Jets and the 757 take teams, bands and incentive groups to game-day cities and sunshine.",
    points: [
      "E175 (76 seats), E190 (100) and 757-200 (180), plus the A220 and A340 on longer legs",
      "Game-day cities: Boston, Phoenix, Denver, Minneapolis, Houston, Seattle and more",
      "Group getaways to Orlando, Las Vegas, Tampa and Cancun",
      "Quick turns and tight slot times, the way charter flying really works",
    ],
    itinerary: {
      title: "Sample road trip: an away game in Phoenix",
      legs: [
        { callsign: "CRX311", aircraft: "B752", note: "Thursday: team, staff and equipment in the 757, KIND to Phoenix Sky Harbor." },
        { callsign: "CRX312", aircraft: "B752", note: "Post-game red-eye back to Indianapolis. Fly a stable approach into KIND at dawn." },
      ],
    },
  },
  {
    division: "Cargo Charter",
    slug: "cargo",
    headline: "Cargo Charter: ad-hoc freight from a cargo city",
    pitch: "Indianapolis International is a major air-cargo airport. Our freighters fly the urgent loads: parts, perishables and anything that can't wait for a scheduled service.",
    points: [
      "A300-600F, MD-11F and 777F, all based at KIND",
      "Domestic runs to Miami, Ontario, Newark and Oakland",
      "Long-haul runs to Anchorage, Leipzig and London Stansted",
      "Cargo routes show dashed on every map",
    ],
    itinerary: {
      title: "Sample rotation: an urgent load to Europe and back",
      legs: [
        { callsign: "CRX607", aircraft: "B77L", note: "777F, KIND to Leipzig/Halle overnight with a heavy main deck. Plan the North Atlantic crossing." },
        { callsign: "CRX608", aircraft: "B77L", note: "Return load back to Indianapolis the next evening." },
      ],
    },
  },
];

// ------------------------------------------------------------------ external links

/** Official vAMSYS documentation for Pegasus ACARS (verified 2026-11-11: 200, "Pegasus ACARS | vAMSYS"). */
export const PEGASUS_URL = "https://vamsys.co.uk/docs/pegasus/pegasus-acars";

/**
 * Where pilots get Pegasus. Phoenix lists Resources → Pegasus ACARS only once the airline's ACARS page
 * exists (features.acars_page); until then the vAMSYS guide is the way to it.
 */
export function pegasusDownload(acarsPage: boolean): string {
  return acarsPage
    ? "In Phoenix, open Resources → Pegasus ACARS to download it."
    : "Download Pegasus ACARS from the vAMSYS Pegasus guide and sign in with your vAMSYS email and password.";
}

/**
 * The Crossroads rules page on vAMSYS (the page pilots accept when they register), built from the
 * airline's login link: https://vamsys.io/<slug>/rules. Null while site.config.json pilot_login_url is
 * unset, because the new airline's link has not been read back yet; every rules link is hidden then.
 */
export function rulesUrl(airline: { pilot_login_url?: string | null }): string | null {
  const match = /^https:[/][/]vamsys[.]io[/]login[/]([A-Za-z0-9-]+)[/]?$/.exec(airline.pilot_login_url ?? "");
  return match ? `https://vamsys.io/${match[1]}/rules` : null;
}

/**
 * The one VATSIM flight plan remark for Crossroads flights. The site tells pilots to file it only once
 * the new airline's VATSIM NOTAM carries it (features.remark_notam); until then it is not shown at all.
 */
export const VATSIM_REMARKS = "CALLSIGN/CROSSROADS";

/** The remark sentence, or null while features.remark_notam is false. */
export function remarkSentence(remarkNotam: boolean): string | null {
  return remarkNotam ? `Put ${VATSIM_REMARKS} in your flight plan remarks.` : null;
}

// ------------------------------------------------------------------ handbook

export const FLIGHT_NUMBER_BLOCKS: { block: string; use: string; base: string }[] = [
  { block: "CRX101–199", use: "Executive, light and mid-size jets and the Piper M500 (incl. point-to-point legs)", base: "KTYQ" },
  { block: "CRX201–299", use: "Group charter", base: "KIND" },
  { block: "CRX301–399", use: "Sports charter", base: "KIND" },
  { block: "CRX401–499", use: "Executive, large-cabin jets (incl. point-to-point legs)", base: "KIND" },
  { block: "CRX501–599", use: "International and long-range (incl. point-to-point legs)", base: "KIND" },
  { block: "CRX601–699", use: "Cargo charter", base: "KIND" },
  { block: "CRX701–799", use: "Executive, light and mid-size jets and the Piper M500 (overflow block, incl. point-to-point legs), and CRX751/752, the Piper M600's own hop between Westfield-Barnes and Hartford", base: "KTYQ" },
];

export const COST_INDEX: { group: string; types: string; guidance: string }[] = [
  { group: "Light and mid-size jets", types: "Mustang, Premier IA, CJ4, Learjet 35A, Phenom 300E, Hawker 800XP, Citation Sovereign+, Citation X", guidance: "No cost index. Fly the type's normal (long-range) cruise schedule. High-speed cruise is fine on short hops." },
  { group: "Turboprops", types: "Piper M500, Piper M600", guidance: "No cost index. Fly the normal cruise power setting. On the 13 nm M600 hop between Westfield-Barnes and Hartford, expect to level off low." },
  { group: "Large-cabin business jets", types: "Longitude, G650, G700", guidance: "Normal cruise Mach. Long-range cruise on transatlantic legs." },
  { group: "Passenger airliners", types: "E175, E190, A220, 757, A340, A380", guidance: "CI 30–50. Up to CI 80 to make up a late departure on a group or sports charter." },
  { group: "Freighters", types: "A300-600F, MD-11F, 777F", guidance: "CI 20–40. Lower on long overwater legs." },
];

export const FUEL_POLICY: string[] = [
  "Dispatch every flight with a SimBrief OFP. The Crew Tools fuel figures are planning estimates, not a dispatch release.",
  "Block fuel = taxi + trip + contingency (5% of trip, minimum 5 minutes) + alternate + final reserve + any extra the captain wants.",
  // The canonical fuel rule, shared with the airline's vAMSYS rules page (strings.ts).
  FUEL_RULE,
  "Crew Tools' quick estimate counts those 45 minutes at holding fuel flow, a little less than normal cruise burns, so take the reserve from your SimBrief OFP.",
  "File an alternate whenever the destination forecast is below VFR or the TAF has TEMPO or PROB groups for low ceilings.",
  "Plan for winter westbound headwinds on the long light-jet legs (Van Nuys, Scottsdale, Las Vegas) and accept a fuel stop if the numbers say so.",
  "Never land with less than final reserve. If you expect to, divert. A diversion is good airmanship and is never punished.",
];

/** Touchdown bands as the PIREP rules name them. Points and review rules are added once the new airline's scoring reads back. */
export const LANDING_RATES: { band: string; label: string; tone: "good" | "ok" | "warn" | "bad" }[] = [
  { band: "Up to 250 fpm", label: "Smooth", tone: "good" },
  { band: "251–400 fpm", label: "Firm", tone: "ok" },
  { band: "401–600 fpm", label: "Hard", tone: "warn" },
  { band: "601–800 fpm", label: "Very hard", tone: "bad" },
  { band: "Over 800 fpm", label: "Excessive", tone: "bad" },
];

export const SOP_RULES: { title: string; body: string; link?: { href: string; label: string } }[] = [
  { title: "Right base, right aircraft", body: "Light and mid-size jets, from the Mustang to the Citation X, start and end at Indianapolis Executive, KTYQ. Everything larger works from Indianapolis International, KIND. The Piper M500 turboprop flies the shorter executive routes, up to about 800 nm, but not the mountain fields. The Piper M600 turboprop flies only its own hop, between Westfield-Barnes and Hartford. Book a route that matches the aircraft." },
  { title: "Gate to gate with Pegasus", link: { href: PEGASUS_URL, label: "Pegasus ACARS guide (vAMSYS docs)" }, body: "Start Pegasus before engine start and leave it running until the engines are off at the gate. No slew, no time acceleration, no in-flight refuelling. If real life calls on an offline flight, pause and say so in your PIREP comments. On VATSIM, never pause a connected aircraft. If you must step away, disconnect first; under active ATC, a short break needs the controller's express permission." },
  { title: "Stabilised or go around", body: "On speed, on path and configured by 1,000 ft above the airport in cloud and 500 ft in visual conditions. If you aren't, go around. Nobody is penalised for a go-around." },
  { title: "Speed and altitude discipline", body: "250 kt below 10,000 ft in the US unless ATC says otherwise. Respect published SID and STAR restrictions and any noise abatement procedure published for the airport." },
  { title: "Online or offline", body: "Fly on VATSIM if you like. You don't have to. Online, use your CRX callsign and follow the VATSIM Code of Conduct. Make every radio call yourself, by voice or text. No pausing or time acceleration while connected." },
  { title: "Write it up", body: "A PIREP comment is optional. If something unusual happened, a line helps staff, but a blank comment is normal and never holds up your PIREP." },
];

// ------------------------------------------------------------------ tours (vAMSYS Activities)

export interface Tour {
  name: string;
  window: string;
  points: number;
  summary: string;
  /** Airport pairs in order; each is a scheduled Crossroads route. */
  legs: [string, string][];
  /** The beginner tour: its first leg is the suggested first flight on the Fly with us page. */
  starter?: boolean;
  /** Shown only while this site.config.json feature switch is true. */
  requires?: FeatureKey;
}

/**
 * Tours listed on the site. Empty until each tour reads back on the new vAMSYS airline with its start
 * date filled; an entry with `requires` shows only while that feature switch is true.
 */
export const TOURS: Tour[] = [];

// ------------------------------------------------------------------ news / NOTAMs

export interface NewsItem {
  date: string; // ISO date
  kind: "News" | "NOTAM" | "Fleet" | "Network";
  title: string;
  body: string;
  link?: { href: string; label: string };
}

/**
 * News, newest first. Each item is added in the commit where what it says became true, dated that day,
 * and a count in an item is frozen at that date. Empty until the new airline's first item.
 */
export const NEWS: NewsItem[] = [];
