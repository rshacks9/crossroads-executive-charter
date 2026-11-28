// The activity feed of the Live page and Home, built in the browser from the snapshot in two lists:
// "Now and recent" (flights in the air, then the latest landings) and "Coming up" (board charters open
// now or within 24 hours, and vAMSYS events starting within 7 days). Every source is owner-filtered by
// the sync already. The feed never names a pilot: it does not read the pilot field at all.

import type { AirlineEvent, Charter, LiveFlight, RecentFlight, Snapshot } from "./data";

export type FeedKind = "airborne" | "landed" | "charter" | "empty_leg" | "event";

export interface FeedItem {
  kind: FeedKind;
  /** The line shown. A flown item listed in automation_flights carries the automation label next to it. */
  text: string;
  automation: boolean;
  /** The moment the item is ordered by: the landing, the charter's or event's start; null for a flight in the air. */
  at: string | null;
}

export interface Feed {
  recent: FeedItem[];
  upcoming: FeedItem[];
}

/** At most this many items per list; Home shows fewer. */
export const FEED_LIMIT = 8;
const HOUR_MS = 3_600_000;
const CHARTER_AHEAD_MS = 24 * HOUR_MS;
const EVENT_AHEAD_MS = 7 * 24 * HOUR_MS;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

function airborne(flight: LiveFlight, typeName: (code: string) => string): FeedItem {
  const parts = [`${flight.callsign ?? flight.flight_number ?? "Flight"} ${flight.from} → ${flight.to}`];
  if (flight.aircraft) parts.push(typeName(flight.aircraft));
  if (flight.phase) parts.push(flight.phase);
  return { kind: "airborne", text: parts.join(", "), automation: flight.automation === true, at: null };
}

function landed(flight: RecentFlight, typeName: (code: string) => string): FeedItem {
  const parts = [`${flight.callsign ?? flight.flight_number ?? "Flight"} landed at ${flight.to} from ${flight.from}`];
  if (flight.aircraft) parts.push(typeName(flight.aircraft));
  if (flight.landing_rate != null) parts.push(`${flight.landing_rate} fpm`);
  return { kind: "landed", text: parts.join(", "), automation: flight.automation === true, at: flight.landed };
}

function charterItem(charter: Charter): FeedItem {
  const leg = `${charter.callsign ?? charter.flight_number ?? "Charter"} ${charter.from} → ${charter.to}`;
  if (charter.kind === "empty_leg") return { kind: "empty_leg", text: `Empty leg: ${leg}`, automation: false, at: charter.start };
  // Only a charter has a client: the fictional, generic one from the route's public remark.
  return { kind: "charter", text: `Charter posted: ${leg}${charter.remarks ? `, fictional client: ${charter.remarks}` : ""}`, automation: false, at: charter.start };
}

function eventItem(event: AirlineEvent): FeedItem {
  const start = new Date(time(event.start));
  const hh = String(start.getUTCHours()).padStart(2, "0");
  const mm = String(start.getUTCMinutes()).padStart(2, "0");
  return { kind: "event", text: `${event.name} starts ${WEEKDAYS[start.getUTCDay()] ?? ""} ${hh}:${mm}Z`, automation: false, at: event.start };
}

/**
 * The two lists at `now`. Now and recent: every flight in the air first, in the snapshot's order, then the
 * landings, newest first. Coming up: charters open now first (the one closing soonest first), then charters
 * opening within 24 hours and events starting within 7 days, merged by start. Each list holds at most
 * FEED_LIMIT items. `typeName` turns a type code into the name shown.
 */
export function activityFeed(snapshot: Pick<Snapshot, "live" | "recent_flights" | "events" | "charters">, now: Date, typeName: (code: string) => string = (code) => code): Feed {
  const at = now.getTime();
  const recentLandings = [...snapshot.recent_flights]
    .filter((f) => !Number.isNaN(time(f.landed)))
    .sort((a, b) => time(b.landed) - time(a.landed));
  const recent = [...snapshot.live.map((f) => airborne(f, typeName)), ...recentLandings.map((f) => landed(f, typeName))].slice(0, FEED_LIMIT);

  const charters = snapshot.charters ?? [];
  const isOpen = (c: Charter) => {
    const start = time(c.start);
    const end = time(c.end);
    return (Number.isNaN(start) || start <= at) && (Number.isNaN(end) || end > at);
  };
  // A charter without an end closes last.
  const endOf = (c: Charter) => (Number.isNaN(time(c.end)) ? Number.MAX_SAFE_INTEGER : time(c.end));
  const open = charters.filter(isOpen).sort((a, b) => endOf(a) - endOf(b));
  const soon: { start: number; item: FeedItem }[] = [
    ...charters
      .filter((c) => !isOpen(c) && time(c.start) > at && time(c.start) <= at + CHARTER_AHEAD_MS)
      .map((c) => ({ start: time(c.start), item: charterItem(c) })),
    ...snapshot.events
      .filter((e) => time(e.start) >= at && time(e.start) <= at + EVENT_AHEAD_MS)
      .map((e) => ({ start: time(e.start), item: eventItem(e) })),
  ].sort((a, b) => a.start - b.start);
  const upcoming = [...open.map(charterItem), ...soon.map((s) => s.item)].slice(0, FEED_LIMIT);
  return { recent, upcoming };
}
