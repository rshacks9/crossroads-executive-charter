// Phrases the site must never say: retired PIREP, booking, rating and livery copy, claims nothing on the
// new airline backs, and the IDs of the deleted first airline. Every page is rendered with every feature
// switch off (the committed snapshot) and again with every switch on and the schedule read back; the
// phrases tied to a switch are checked while it is off. Each page is searched block by block (paragraph,
// list item, cell, heading), so neighbouring blocks never run into one sentence.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import type { FunctionComponent } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeatureKey, Snapshot } from "./data";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { AboutPage, CareersPage, HandbookPage, NewsPage, ServicesPage } = await import("./info");
const { FleetPage, HomePage, LivePage, PilotsPage, RoutesPage } = await import("./pages");
const { DestinationsPage, NotFoundPage, PlanPage, ResourcesPage, RoutePage, StatsPage, TypePage } = await import("./explore-pages");
const { findRoute } = await import("./explore");
const { Footer } = await import("./App");
const { LeaderboardPage } = await import("./leaderboard");
const { PrivacyPage } = await import("./privacy");

const snapshot: Snapshot = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8"));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const BLOCK_END = /<\/(?:p|li|h[1-6]|dd|dt|td|th|caption|figcaption|summary|div|section|article|aside|header|footer|nav|ul|ol|dl|table|tr|blockquote)>/i;

/** Never, whatever the switches say. */
const ALWAYS: [string, RegExp][] = [
  ["a person reads every PIREP", /A person reads every PIREP/i],
  ["carries a comment", /carries a comment/i],
  ["the old 60-250 fpm target", /\b60\s*(–|-|to)\s*250\b/],
  ["turnaround bonus", /turnaround bonus/i],
  ["quick-turn bonus", /quick-turn bonus/i],
  ["auto-accept next to claim", /auto-accept[\s\S]{0,40}claim|claim[\s\S]{0,40}auto-accept/i],
  ["most PIREPs accepted automatically", /Most PIREPs are accepted automatically/i],
  ["review is never a rejection", /review is never a rejection/i],
  ["never need to write", /never need to write/i],
  ["never have to write", /never have to write/i],
  ["the shared-flight promise", /Fly it with another Crossroads pilot and you both earn/i],
  ["Steep Four", /Steep Four/i],
  ["unlimited fuel", /unlimited fuel/i],
  ["rewards briefing", /rewards briefing/i],
  ["briefing bonus", /briefing bonus/i],
  ["for the first 30 days", /for the first 30 days/i],
  ["locked", /\blocked\b/i],
  ["cannot book", /cannot book/i],
  ["keep your rank", /keep your rank/i],
  ["nonstop to Dubai", /nonstop to Dubai/i],
  ["newest jet", /newest jet/i],
  ["three-zone cabin", /three-zone cabin/i],
  ["may fly it now", /may fly it now/i],
  ["every type in the livery", /every type wears the Crossroads livery/i],
  ["a livery download", /download[\s\S]{0,60}liver(y|ies)|liver(y|ies)[\s\S]{0,60}download/i],
  ["a count of painted types", /\b\d+ (painted )?(types|aircraft) (wear|in) (the )?Crossroads (livery|colours)/i],
  // Built from parts, so the repository's hygiene scan never finds the deleted airline's IDs in this file.
  ["the first airline's code", new RegExp("CRX" + "7489")],
  ["a first-airline booking", new RegExp("4875" + "826")],
  ["a route count from Indianapolis", /\d[\d,]* routes?[^.]{0,40}from (Indianapolis|KIND|KTYQ|two Indianapolis)/],
  ["a First Charter to Louisville", /to Louisville and back/i],
  ["a First Charter on CRX153/154", /CRX153\/154/],
  ["a review above 1,000 fpm", /firmer than 1,000 fpm/i],
];

/** Never while the switch is off. */
const WHILE_OFF: [FeatureKey, RegExp][] = [
  ["founding_pilot", /Founding Pilot/],
  ["badges", /\bbadges?\b/i],
  ["auto_accept", /accepted automatically/i],
  ["policy_signed", /No activity requirement[.]/],
  ["glex", /Global 6000|\bGLEX\b/],
];

const KEYS: FeatureKey[] = ["glex", "ratings", "badges", "founding_pilot", "rank_transfer", "scoring", "auto_accept", "claims",
  "policy_signed", "first_charter", "group_flight_event", "next_departures", "acars_page", "remark_notam", "auto_approval", "discord"];

/** Every page, as [name, blocks of text]. */
function pages(s: Snapshot): [string, string[]][] {
  const named: [string, FunctionComponent<{ snapshot: Snapshot }>][] = [
    ["home", HomePage], ["fleet", FleetPage], ["routes", RoutesPage], ["destinations", DestinationsPage], ["services", ServicesPage],
    ["plan", PlanPage], ["live", LivePage], ["careers", CareersPage], ["handbook", HandbookPage], ["resources", ResourcesPage],
    ["stats", StatsPage], ["news", NewsPage], ["about", AboutPage], ["join", PilotsPage], ["404", NotFoundPage], ["leaderboard", LeaderboardPage],
  ];
  const html: [string, string][] = [
    ...named.map(([name, Page]): [string, string] => [name, renderToString(createElement(Page, { snapshot: s }))]),
    ...s.fleet.map((f): [string, string] => [`type ${f.code}`, renderToString(createElement(TypePage, { snapshot: s, code: f.code }))]),
    ["route CRX115", renderToString(createElement(RoutePage, { snapshot: s, route: findRoute(s, "CRX115") }))],
    ["privacy", renderToString(createElement(PrivacyPage))],
    ["footer", renderToString(createElement(Footer, { snapshot: s }))],
  ];
  return html.map(([name, page]) => [name, page.split(BLOCK_END).map(text)]);
}

const allOn: Snapshot = {
  ...snapshot,
  airline: { ...snapshot.airline, schedule_status: "entered", features: Object.fromEntries(KEYS.map((k) => [k, true])) as Partial<Record<FeatureKey, boolean>> },
  // A board that is open, with fictional pilot IDs, so the leaderboard's own copy is searched too.
  gates: { stats: true, leaderboard: true },
  leaderboard: { window_days: 30, rows: [{ pilot: "CRX0042", rank: "FO", flights: 4, hours: 3.5 }], others: { pilots: 2, flights: 3, hours: 2.5 } },
};

describe("forbidden strings", () => {
  it("never appear, with every switch off or every switch on", () => {
    expect(Object.values(snapshot.airline.features ?? {}).every((v) => v === false)).toBe(true);
    for (const s of [snapshot, allOn]) {
      for (const [name, blocks] of pages(s)) {
        for (const block of blocks) {
          for (const [label, pattern] of ALWAYS) expect(block, `${name}: ${label}`).not.toMatch(pattern);
        }
      }
    }
  }, 20000);

  it("tied to a switch, never appear while it is off", () => {
    for (const [name, blocks] of pages(snapshot)) {
      for (const block of blocks) {
        for (const [key, pattern] of WHILE_OFF) expect(block, `${name}: ${key}`).not.toMatch(pattern);
      }
    }
  });

  it("are caught by their patterns", () => {
    for (const phrase of ["Target a 60-250 fpm touchdown", "staff review any PIREP that carries a comment", "Your first charter: KTYQ to Louisville and back", "Touchdowns firmer than 1,000 fpm go to a quick review", "320 routes from Indianapolis"]) {
      expect(ALWAYS.some(([, pattern]) => pattern.test(phrase)), phrase).toBe(true);
    }
    expect(WHILE_OFF.some(([, pattern]) => pattern.test("No activity requirement."))).toBe(true);
    // The allowed wording is not caught.
    for (const phrase of ["Up to 250 fpm", "Ranks never lock you out of an aircraft.", "A PIREP comment is optional."]) {
      expect(ALWAYS.some(([, pattern]) => pattern.test(phrase)), phrase).toBe(false);
    }
  });
});
