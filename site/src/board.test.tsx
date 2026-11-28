// The charter board (Live page and Home) and the public leaderboard, rendered against the committed
// snapshot and against fictional fixtures. Leaflet needs a DOM, so the map module is stubbed.
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Charter, Leaderboard, Snapshot } from "./data";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { CharterBoard, HomePage, LivePage, charterWindow } = await import("./pages");
const { LEADERBOARD_CAPTION, LEADERBOARD_CLOSED, LeaderboardPage, sortLeaders } = await import("./leaderboard");
const { App, ROUTES } = await import("./App");

const snapshot: Snapshot = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8"));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

/** A fictional board row: a generic client, never a real team, company or person. */
const charter = (kind: Charter["kind"], callsign: string, remarks: string | null): Charter => ({
  kind, callsign, flight_number: null, from: "KTYQ", to: "KTEB", types: ["C25C"], start: "2026-12-01T18:00:00Z",
  end: "2026-12-04T18:00:00Z", departure_time: null, distance_nm: 558, remarks, source: "route",
});

describe("open and upcoming charters", () => {
  it("shows nothing while the snapshot lists no charter", () => {
    expect(snapshot.charters ?? []).toEqual([]);
    expect(renderToString(<CharterBoard snapshot={snapshot} />)).toBe("");
    expect(text(renderToString(<LivePage snapshot={snapshot} />))).not.toContain("Open and upcoming charters");
    expect(text(renderToString(<HomePage snapshot={snapshot} />))).not.toContain("Open and upcoming charters");
  });

  it("lists each charter with its window in UTC; only a charter names its fictional client", () => {
    const board: Snapshot = { ...snapshot, charters: [charter("charter", "CRX1001", "A touring band, 12 passengers"), charter("empty_leg", "CRX1002", "never shown")] };
    const live = text(renderToString(<LivePage snapshot={board} />));
    expect(live).toContain("Open and upcoming charters");
    expect(live).toContain("Fictional client: A touring band, 12 passengers");
    expect(live).toContain("Empty leg");
    expect(live).not.toContain("never shown");
    expect(live).toContain("Charters are fictional trips for flight simulation.");
    expect(charterWindow(charter("charter", "CRX1001", null))).toMatch(/^Bookable 1 Dec.* 18:00 UTC to 4 Dec.* 18:00 UTC$/);
    expect(charterWindow({ start: null, end: null })).toBeNull();
    expect(text(renderToString(<HomePage snapshot={board} />))).toContain("Open and upcoming charters: 2.");
  });
});

describe("the public leaderboard", () => {
  const rows = [
    { pilot: "CRX0042", rank: "FO", flights: 4, hours: 3.5 },
    { pilot: "CRX0007", rank: null, flights: 6, hours: 2.0 },
    { pilot: "CRX0100", rank: "CPT", flights: 4, hours: 9.1 },
  ];
  const open = (others: Leaderboard["others"]): Snapshot => ({
    ...snapshot,
    gates: { stats: true, leaderboard: true },
    leaderboard: { window_days: 30, rows, others },
  });

  it("is not in the menu, and says only that it appears later while its gate is closed", () => {
    const route = ROUTES.find((r) => r.path === "leaderboard");
    expect(route?.nav).toBe(false);
    expect(snapshot.leaderboard ?? null).toBeNull();
    const closed = text(renderToString(<LeaderboardPage snapshot={snapshot} />));
    expect(closed).toContain(LEADERBOARD_CLOSED);
    expect(closed).not.toMatch(/CRX\d/);
    // Even a board in the document stays hidden while the gate is closed.
    const gated = text(renderToString(<LeaderboardPage snapshot={{ ...open(null), gates: { stats: true, leaderboard: false } }} />));
    expect(gated).toContain(LEADERBOARD_CLOSED);
    expect(gated).not.toContain("CRX0042");
    expect(text(renderToString(<App />))).not.toContain("Leaderboard");
  });

  it("ranks by accepted flights, then hours, by pilot ID only, with the others line and the founder left out", () => {
    expect(sortLeaders(rows, false).map((r) => r.pilot)).toEqual(["CRX0007", "CRX0100", "CRX0042"]);
    expect(sortLeaders(rows, true).map((r) => r.pilot)).toEqual(["CRX0100", "CRX0042", "CRX0007"]);
    const page = text(renderToString(<LeaderboardPage snapshot={open({ pilots: 3, flights: 5, hours: 4.25 })} />));
    expect(page).toContain(LEADERBOARD_CAPTION);
    expect(page).toContain("1 CRX0007 — 6 2.0");
    expect(page).toContain("3 other pilots: 5 flights, 4.3 h");
    expect(page).toContain("The founder's flights are not ranked here.");
    expect(page).toContain("Sort by hours");
    expect(page).toContain("Ask staff or in a comment on your next PIREP. Changes usually appear within an hour.");
    expect(text(renderToString(<LeaderboardPage snapshot={open(null)} />))).not.toContain("other pilots");
  });
});
