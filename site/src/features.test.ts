// The feature switches of site.config.json: one per v2 feature that may not exist on the new airline yet.
// A switch is set to true only in the commit that follows its read-back; while it is false, whatever it
// gates renders nothing.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import type { FunctionComponent } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeatureKey, Snapshot } from "./data";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { CareersPage, HandbookPage, NewsPage, ServicesPage, AboutPage } = await import("./info");
const { FleetPage, HomePage, LivePage, PilotsPage, RoutesPage } = await import("./pages");
const { DestinationsPage, NotFoundPage, PlanPage, ResourcesPage, StatsPage, TypePage } = await import("./explore-pages");
const { Footer } = await import("./App");
const { LeaderboardPage } = await import("./leaderboard");
const { PrivacyPage } = await import("./privacy");

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf-8");
const snapshot: Snapshot = JSON.parse(read("../public/data/snapshot.json"));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

/** Every switch, once: the type checker fails this table if FeatureKey gains or loses a key. */
const SWITCHES: Record<FeatureKey, true> = {
  glex: true, ratings: true, badges: true, founding_pilot: true, rank_transfer: true, scoring: true, auto_accept: true, claims: true,
  policy_signed: true, first_charter: true, group_flight_event: true, next_departures: true, acars_page: true, remark_notam: true,
  auto_approval: true, discord: true,
};
const KEYS = Object.keys(SWITCHES).sort();

const withSwitches = (on: Partial<Record<FeatureKey, boolean>>, extra: Partial<Snapshot["airline"]> = {}): Snapshot =>
  ({ ...snapshot, airline: { ...snapshot.airline, ...extra, features: { ...snapshot.airline.features, ...on } } });

/** Every page of the site as text, for one snapshot. */
function everyPage(s: Snapshot): string {
  const pages: FunctionComponent<{ snapshot: Snapshot }>[] = [HomePage, FleetPage, RoutesPage, DestinationsPage, ServicesPage, PlanPage, LivePage, CareersPage, HandbookPage, ResourcesPage, StatsPage, NewsPage, AboutPage, PilotsPage, NotFoundPage, LeaderboardPage];
  const html = [
    ...pages.map((Page) => renderToString(createElement(Page, { snapshot: s }))),
    ...s.fleet.map((f) => renderToString(createElement(TypePage, { snapshot: s, code: f.code }))),
    renderToString(createElement(PrivacyPage)),
    renderToString(createElement(Footer, { snapshot: s })),
  ];
  return html.map(text).join(" ");
}

/** What each switch opens, as the pages word it; none of it may show while the switch is off. */
const GATED: Partial<Record<FeatureKey, RegExp>> = {
  glex: /Global 6000|\bGLEX\b|N6KCR/,
  auto_accept: /accepted automatically/,
  remark_notam: /CALLSIGN[/]CROSSROADS/,
  discord: /discord/i,
  acars_page: /In Phoenix, open Resources/,
  // The tour's name only: its routes, CRX149/150, are on the schedule whatever the switch says.
  first_charter: /First Charter/,
  rank_transfer: /Bring your rank/,
  auto_approval: /No staff approval needed/,
  founding_pilot: /Founding Pilot/,
  badges: /\bbadges?\b/i,
  ratings: /type rating|checkride/i,
  scoring: /up to 250 fpm as smooth/,
  next_departures: /Next Departures/,
};

describe("feature switches", () => {
  it("are exactly the sixteen keys, the same in site.config.json, the snapshot, the sync and the site code", () => {
    expect(KEYS).toHaveLength(16);
    const config = JSON.parse(read("../../site.config.json"));
    expect(Object.keys(config.features).sort()).toEqual(KEYS);
    for (const key of KEYS) expect(typeof config.features[key], key).toBe("boolean");
    expect(Object.keys(snapshot.airline.features ?? {}).sort()).toEqual(KEYS);
    // The sync publishes only its own allowlist of keys (snapshot.py FEATURE_KEYS), so a key the site does not know is dropped.
    const sync = /FEATURE_KEYS = [(]([^)]*)[)]/.exec(read("../../sync/crossroads_sync/snapshot.py"))?.[1] ?? "";
    expect([...sync.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort()).toEqual(KEYS);
  });

  it("all off (the committed snapshot): no page shows anything a switch gates, even with the Discord invite set", () => {
    for (const key of KEYS) expect(snapshot.airline.features?.[key as FeatureKey], key).toBe(false);
    const pages = everyPage(withSwitches({}, { discord_url: "https://discord.example/crossroads" }));
    for (const [key, pattern] of Object.entries(GATED)) if (pattern) expect(pages, key).not.toMatch(pattern);
  });

  it("each switch that has site copy opens it on its own", () => {
    const pilots = (on: Partial<Record<FeatureKey, boolean>>, extra: Partial<Snapshot["airline"]> = {}) => text(renderToString(createElement(PilotsPage, { snapshot: withSwitches(on, extra) })));
    expect(text(renderToString(createElement(HandbookPage, { snapshot: withSwitches({ glex: true }) })))).toContain("Global 6000");
    expect(text(renderToString(createElement(ServicesPage, { snapshot: withSwitches({ glex: true }) })))).toContain("Global 6000");
    expect(pilots({ auto_accept: true })).toContain("accepted automatically");
    expect(pilots({ remark_notam: true })).toContain("put CALLSIGN/CROSSROADS in your flight plan remarks");
    expect(pilots({ acars_page: true })).toContain("In Phoenix, open Resources");
    expect(pilots({ first_charter: true })).toContain("First Charter tour");
    expect(pilots({ rank_transfer: true })).toContain("Bring your rank");
    expect(pilots({ auto_approval: true })).toContain("No staff approval needed.");
    // Discord needs both: the invite and the switch.
    expect(pilots({ discord: true }, { discord_url: null })).not.toMatch(/discord/i);
    expect(pilots({ discord: true }, { discord_url: "https://discord.example/crossroads" })).toContain("Join the Discord");
  });
});
