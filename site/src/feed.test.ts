// The activity feed (feed.ts) and its component on the Live page and Home. Every flight, charter, event
// and pilot here is a fictional test fixture.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AirlineEvent, Charter, LiveFlight, RecentFlight, Snapshot } from "./data";
import { FEED_LIMIT, activityFeed } from "./feed";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { ActivityFeed, HomePage, LivePage } = await import("./pages");

const snapshot: Snapshot = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8"));
const NOW = new Date("2026-12-10T18:00:00Z"); // a Thursday
const iso = (hours: number, from: Date = NOW) => new Date(from.getTime() + hours * 3_600_000).toISOString();
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const inAir = (callsign: string, extra: Partial<LiveFlight> = {}): LiveFlight => ({
  callsign, flight_number: null, from: "KTYQ", to: "KMDW", phase: "Cruise", aircraft: "C25C", aircraft_name: null, registration: null,
  pilot: null, rank: null, network: null, lat: 41, lon: -87, altitude_ft: 25000, groundspeed_kt: 400, heading: 300, route_nm: 150,
  remaining_nm: 60, eta: null, ...extra,
});
const landedAt = (callsign: string, hoursAgo: number, extra: Partial<RecentFlight> = {}, from: Date = NOW): RecentFlight => ({
  callsign, flight_number: null, from: "KMDW", to: "KTYQ", aircraft: "C510", landing_rate: -120, duration_min: 40, landed: iso(-hoursAgo, from), ...extra,
});
const board = (kind: Charter["kind"], callsign: string, startH: number, endH: number, remarks: string | null = null, from: Date = NOW): Charter => ({
  kind, callsign, flight_number: null, from: "KTYQ", to: "KTEB", types: ["C25C"], start: iso(startH, from), end: iso(endH, from),
  departure_time: null, distance_nm: 558, remarks, source: "route",
});
const event = (name: string, startH: number, from: Date = NOW): AirlineEvent => ({
  name, kind: null, description: null, start: iso(startH, from), end: iso(startH + 2, from), image: null, tags: [],
  registration_required: false, registrations: null, points: null,
});
const quiet = { live: [], recent_flights: [], events: [], charters: [] };

describe("the activity feed", () => {
  it("lists every flight in the air first, then the landings, newest first", () => {
    const feed = activityFeed({ ...quiet, live: [inAir("CRX101"), inAir("CRX103")], recent_flights: [landedAt("CRX150", 5), landedAt("CRX152", 1), landedAt("CRX154", 3)] }, NOW);
    expect(feed.recent.map((i) => i.kind)).toEqual(["airborne", "airborne", "landed", "landed", "landed"]);
    expect(feed.recent.map((i) => i.text.split(" ")[0])).toEqual(["CRX101", "CRX103", "CRX152", "CRX154", "CRX150"]);
    expect(feed.recent[0]?.text).toBe("CRX101 KTYQ → KMDW, C25C, Cruise");
    expect(feed.recent[2]?.text).toBe("CRX152 landed at KTYQ from KMDW, C510, -120 fpm");
    // The type name comes from the caller.
    expect(activityFeed({ ...quiet, live: [inAir("CRX101")] }, NOW, (code) => (code === "C25C" ? "Citation CJ4" : code)).recent[0]?.text).toBe("CRX101 KTYQ → KMDW, Citation CJ4, Cruise");
    expect(feed.upcoming).toEqual([]);
  });

  it("merges charters and events by start, open charters first, and leaves out what starts too far ahead", () => {
    const feed = activityFeed({
      ...quiet,
      charters: [
        board("charter", "CRX1003", 10, 82, "a touring band, 9 passengers (story only)"),
        board("empty_leg", "CRX1004", 2, 98, "positions the aircraft for charter CRX1003"),
        board("charter", "CRX1001", -5, 30), // open now, closes in 30 h
        board("charter", "CRX1009", -2, 20), // open now, closes first
        board("charter", "CRX1011", 30, 102), // opens in 30 h: more than 24 h ahead
        board("charter", "CRX1013", -80, -8), // closed
      ],
      events: [event("Group flight", 6), event("Far away", 24 * 8), event("Already started", -1)],
    }, NOW);
    expect(feed.upcoming.map((i) => i.kind)).toEqual(["charter", "charter", "empty_leg", "event", "charter"]);
    expect(feed.upcoming.map((i) => i.text)).toEqual([
      "Charter posted: CRX1009 KTYQ → KTEB",
      "Charter posted: CRX1001 KTYQ → KTEB",
      "Empty leg: CRX1004 KTYQ → KTEB",
      "Group flight starts Friday 00:00Z",
      "Charter posted: CRX1003 KTYQ → KTEB, fictional client: a touring band, 9 passengers (story only)",
    ]);
    expect(feed.recent).toEqual([]);
  });

  it("puts no item in both lists, carries the automation flag and never names a pilot", () => {
    const busy = {
      live: [inAir("CRX115", { automation: true }), inAir("CRX120", { pilot: "jsmith-fictional", rank: "FO" })],
      recent_flights: [landedAt("CRX116", 1, { automation: true }), landedAt("CRX122", 2)],
      charters: [board("charter", "CRX1001", -1, 40)],
      events: [event("Group flight", 6)],
    };
    const feed = activityFeed(busy, NOW);
    const recent = new Set(feed.recent.map((i) => i.text));
    expect(feed.upcoming.filter((i) => recent.has(i.text))).toEqual([]);
    expect(feed.recent.filter((i) => i.automation).map((i) => i.text.split(" ")[0])).toEqual(["CRX115", "CRX116"]);
    expect(feed.upcoming.every((i) => !i.automation)).toBe(true);
    expect(JSON.stringify(feed)).not.toContain("jsmith");
    const live = renderToString(createElement(LivePage, { snapshot: { ...snapshot, ...busy, generated_at: new Date().toISOString() } }));
    // The feed section (after the live board, which shows a pilot only when the sync publishes one).
    const start = live.indexOf("Now and recent");
    expect(start).toBeGreaterThan(-1);
    expect(live.slice(start)).not.toContain("jsmith");
  });

  it("holds at most eight items per list", () => {
    const many = Array.from({ length: 12 }, (_, i) => inAir(`CRX${101 + 2 * i}`));
    expect(FEED_LIMIT).toBe(8);
    expect(activityFeed({ ...quiet, live: many }, NOW).recent).toHaveLength(FEED_LIMIT);
  });

  it("is empty for empty sources, and each list with nothing in it is left out with its heading", () => {
    expect(activityFeed(quiet, NOW)).toEqual({ recent: [], upcoming: [] });
    // The committed snapshot is the schedule preview: no flights, events or charters, so no feed at all.
    expect(renderToString(createElement(ActivityFeed, { snapshot, limit: 8 }))).toBe("");
    const now = new Date();
    const flying: Snapshot = { ...snapshot, live: [inAir("CRX101")] };
    const onlyRecent = text(renderToString(createElement(ActivityFeed, { snapshot: flying, limit: 8 })));
    expect(onlyRecent).toContain("Now and recent");
    expect(onlyRecent).not.toContain("Coming up");
    const posted: Snapshot = { ...snapshot, charters: [board("charter", "CRX1001", -1, 40, null, now)] };
    const onlyUpcoming = text(renderToString(createElement(ActivityFeed, { snapshot: posted, limit: 8 })));
    expect(onlyUpcoming).toContain("Coming up");
    expect(onlyUpcoming).not.toContain("Now and recent");
    // Home shows "Coming up" only (its live cards and latest flights show the flights), and no more than four.
    expect(text(renderToString(createElement(HomePage, { snapshot: flying })))).not.toContain("Now and recent");
    const five: Snapshot = { ...snapshot, charters: Array.from({ length: 5 }, (_, i) => board("charter", `CRX${1001 + 2 * i}`, -1, 40 + i, null, now)) };
    expect(text(renderToString(createElement(HomePage, { snapshot: five }))).match(/Charter posted:/g)).toHaveLength(4);
  });
});
