import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { AirlineEvent, Charter, Division, FleetType, LiveFlight, Rank, Route, Snapshot } from "./data";
import {
  POINT_TO_POINT,
  countsPublic,
  filterRoutes,
  formatCompact,
  formatDate,
  formatDuration,
  formatFeet,
  formatNumber,
  hasFeature,
  hashParam,
  networkFacts,
  payloadTonnes,
  progressPercent,
  routeInDivision,
  undatedRoutes,
} from "./data";
import { Ago } from "./clock";
import { AUTOMATION_DETAIL, AUTOMATION_DISCLOSURE, AUTOMATION_LABEL, FLEET_INFO, NEWS, PEGASUS_URL, SERVICES, TOURS, VATSIM_REMARKS, baseFor, pegasusDownload, rulesUrl } from "./content";
import type { NewsItem } from "./content";
import { LiveMap, divisionColor } from "./LiveMap";
import { ExploreMap } from "./ExploreMap";
import { ExplorerPanel, RouteTable } from "./explore-pages";
import { airportHref, defaultSimTypes, divisionBaseLabel, firstFlight, jumpTo, listJoin, mapLegendKeys, networkStats, routeHref, routesForTypes, typeHref } from "./explore";
import type { FirstFlight } from "./explore";
import { capital, countWords } from "./html-facts";
import { ACTIVITY_30, BOOKING_RULE, DISCLOSURE, FREE } from "./strings";
import { activityFeed } from "./feed";
import type { FeedItem } from "./feed";

// The automation wording lives in content.ts, where the live map reads it too.
export { AUTOMATION_DETAIL, AUTOMATION_DISCLOSURE, AUTOMATION_LABEL };

export interface PageProps {
  snapshot: Snapshot;
}

// ------------------------------------------------------------------ shared bits

export function SectionHead({ eyebrow, title, action, intro }: { eyebrow: string; title: string; action?: { href: string; label: string }; intro?: string }) {
  return (
    <div className="section-head">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
        {intro ? <p className="section-intro">{intro}</p> : null}
      </div>
      {action ? <a className="text-link" href={action.href}>{action.label} →</a> : null}
    </div>
  );
}

export function PageHeader({ eyebrow, title, lede, children, className }: { eyebrow: string; title: string; lede?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <header className={className ? `page-header ${className}` : "page-header"}>
      <div className="page-header__inner">
        {/* One block for the text, so from 1000 px the header facts can sit beside it (styles.css). */}
        <div className="page-header__text">
          <p className="eyebrow eyebrow--on-ink">{eyebrow}</p>
          <h1 className="page-title">{title}</h1>
          {lede ? <p className="page-header__lede">{lede}</p> : null}
        </div>
        {children}
      </div>
    </header>
  );
}

export function Leg({ from, to, snapshot }: { from: string; to: string; snapshot: Snapshot }) {
  const a = snapshot.airports[from];
  const b = snapshot.airports[to];
  return (
    <span className="leg">
      <abbr title={a?.name ?? from}>{from}</abbr>
      <span className="leg__arrow" aria-hidden="true">→</span><span className="visually-hidden"> to </span>
      <abbr title={b?.name ?? to}>{to}</abbr>
    </span>
  );
}

function Progress({ flight }: { flight: LiveFlight }) {
  const pct = progressPercent(flight);
  if (pct === null) return <span className="muted">—</span>;
  return (
    <span className="progress" role="img" aria-label={`${pct}% complete`}>
      <span className="progress__bar" style={{ width: `${pct}%` }} />
    </span>
  );
}

export function bases(snapshot: Snapshot): string[] {
  return [...new Set(snapshot.hubs.flatMap((hub) => hub.airports))];
}

const NO_ROUTES: Route[] = [];

/**
 * The routes a live map draws: none while flights are in the air, else the whole schedule. Always the
 * same array for the same snapshot, so a re-render of the page (menu, search, a selected flight) does
 * not redraw the map, close its tooltips and undo the visitor's zoom.
 */
export function liveMapRoutes(snapshot: Snapshot): Route[] {
  return snapshot.live.length ? NO_ROUTES : snapshot.routes;
}

/**
 * Registration is open when join_url is set in site.config.json: the airline's vAMSYS sign-up page,
 * https://vamsys.io/register/<slug>. It stays unset until that page shows the sign-up form signed out.
 */
export function registrationOpen(snapshot: Pick<Snapshot, "airline">): boolean {
  return Boolean(snapshot.airline.join_url);
}

/** Where the join buttons go: the vAMSYS sign-up page while registration is open, otherwise the Fly-with-us page. */
export function joinHref(snapshot: Pick<Snapshot, "airline">): { href: string; external: boolean } {
  const { join_url } = snapshot.airline;
  return join_url ? { href: join_url, external: true } : { href: "#/pilots", external: false };
}

export const REGISTER_LABEL = "Register on vAMSYS";
/** The Discord link on Fly with us and in the footer, shown only once discord_url is set in site.config.json. */
export const DISCORD_LABEL = "Join the Discord";
/** The label of the buttons that lead to the Fly-with-us page. */
export const HOW_TO_JOIN = "How to join";

/** "Register on vAMSYS" while registration is open, "How to join" until then. One label per action, site-wide. */
export function JoinButton({ snapshot, quiet = false }: { snapshot: Snapshot; quiet?: boolean }) {
  const join = joinHref(snapshot);
  return (
    <a className={`button${quiet ? " button--ghost" : ""}`} href={join.href} rel={join.external ? "noopener" : undefined}>
      {join.external ? REGISTER_LABEL : HOW_TO_JOIN}
    </a>
  );
}

/**
 * The terms of joining, from the canonical strings: free to join and fly, and the 30-day activity line once
 * the pages build has it. Never the bare "No activity requirement." on its own.
 */
export const JOIN_TERMS = ACTIVITY_30 ? `${FREE} ${ACTIVITY_30}` : FREE;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The month the airline opened on vAMSYS ("December 2026"), from site.config.json va_opened, or null until it is read. */
export function openedMonth(snapshot: Pick<Snapshot, "airline">): string | null {
  const match = /^([0-9]{4})-([0-9]{2})$/.exec(snapshot.airline.va_opened ?? "");
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month} ${match[1]}` : null;
}

/** "Crossroads opened on vAMSYS in <month> and is just getting started.", or the undated form until va_opened is set. */
export function openedPhrase(snapshot: Pick<Snapshot, "airline">): string {
  const month = openedMonth(snapshot);
  return month ? `Crossroads opened on vAMSYS in ${month} and is just getting started.` : "Crossroads is a new airline on vAMSYS and is just getting started.";
}

/** The honest note for visitors: a new airline. No pilot counts, and nothing that implies other pilots. */
export function newAirlineNote(snapshot: Pick<Snapshot, "airline">): string {
  return `${openedPhrase(snapshot)} You could be one of the first.`;
}

/** "First pilots welcome." until the Founding Pilot rank exists and its criteria are signed (features.founding_pilot). */
export const FIRST_PILOTS = "First pilots welcome.";

/** The home page's closing line: a new airline, the join terms, and the KTYQ type that comes with MSFS 2024 when there is one. */
export function foundingLine(snapshot: Pick<Snapshot, "airline" | "fleet">): string {
  const starters = defaultSimTypes(snapshot).filter((f) => baseFor(f.code) === "KTYQ").map((f) => shortName(f.name));
  const start = starters.length
    ? `Start as a Cadet at KTYQ in the ${listJoin(starters)}, which ${starters.length === 1 ? "comes" : "come"} with MSFS 2024.`
    : "Start as a Cadet at KTYQ.";
  return `${newAirlineNote(snapshot)} ${JOIN_TERMS} ${start}`;
}

/** The ranks a pilot earns in order, without the honorary ones. */
export function rankLadder(snapshot: Pick<Snapshot, "ranks">): Rank[] {
  return snapshot.ranks.filter((r) => !r.honorary);
}

/** "Six ranks from Cadet to Chief Pilot": counted and named from the ladder in vAMSYS. */
export function ladderPhrase(ladder: readonly Rank[]): string {
  const first = ladder[0];
  const last = ladder[ladder.length - 1];
  if (!first || !last || ladder.length < 2) return "Ranks";
  return `${capital(countWords(ladder.length, "rank", "ranks"))} from ${first.name} to ${last.name}`;
}

function divisionFor(snapshot: Snapshot, code: string): { division: Division; index: number } | null {
  const index = snapshot.airline.divisions.findIndex((d) => d.fleets.includes(code));
  return index >= 0 ? { division: snapshot.airline.divisions[index]!, index } : null;
}

export function DivisionDot({ index }: { index: number }) {
  return <span className="division-dot" style={{ background: divisionColor(index) }} aria-hidden="true" />;
}

export function shortName(name: string): string {
  return name.replace(/^(Cessna|Airbus|Embraer|Boeing|Gulfstream|McDonnell Douglas|Beechcraft|Bombardier) /, "");
}

/** Key for a route map: only the division colours, and the dashed cargo line, that it draws for `routes`. */
export function MapLegend({ snapshot, routes }: { snapshot: Snapshot; routes: Route[] }) {
  const divisions = snapshot.airline.divisions;
  if (!divisions.length) return null;
  const keys = mapLegendKeys(routes, divisions, snapshot.airports);
  const drawn = keys.divisions.filter((i) => i < divisions.length);
  if (!drawn.length && !keys.cargo) return null;
  return (
    <ul className="legend" aria-label="Map legend">
      {drawn.map((i) => (
        <li key={divisions[i]!.name}><DivisionDot index={i} />{divisions[i]!.name}</li>
      ))}
      {keys.cargo ? <li><span className="legend__dash" aria-hidden="true" />Cargo routes dashed</li> : null}
    </ul>
  );
}

function LiveUnavailable({ snapshot }: PageProps) {
  return snapshot.unavailable.includes("flight_map") ? (
    <p className="callout">Live tracking is temporarily unavailable. It will return on the next data refresh.</p>
  ) : null;
}

/** "Flown by automation", with the whole sentence for screen readers. */
export function AutomationLabel() {
  return (
    <span className="tag tag--automation">
      {AUTOMATION_LABEL}
      <span className="visually-hidden">{`: ${AUTOMATION_DETAIL}`}</span>
    </span>
  );
}

function FlightCard({ flight, snapshot }: { flight: LiveFlight; snapshot: Snapshot }) {
  return (
    <li className="flight-card">
      <div className="flight-card__top">
        <strong className="callsign">{flight.callsign ?? flight.flight_number ?? "Flight"}</strong>
        <span className="phase">{flight.phase ?? "En route"}</span>
      </div>
      {flight.automation ? <AutomationLabel /> : null}
      <Leg from={flight.from} to={flight.to} snapshot={snapshot} />
      <Progress flight={flight} />
      <p className="flight-card__meta">
        {flight.aircraft ?? "Aircraft"} · {formatFeet(flight.altitude_ft)}
        {flight.groundspeed_kt != null ? ` · ${flight.groundspeed_kt} kt` : ""}
        {flight.pilot ? ` · ${flight.rank ? `${flight.rank} ` : ""}${flight.pilot}` : ""}
      </p>
    </li>
  );
}

export function EventItem({ event }: { event: AirlineEvent }) {
  const start = event.start ? new Date(event.start) : null;
  const valid = start && !Number.isNaN(start.getTime());
  return (
    <li className="event">
      <div className="event__date" aria-hidden={valid ? "true" : undefined}>
        {valid ? (
          <>
            <span>{start.toLocaleString("en-US", { month: "short" })}</span>
            <strong>{start.getDate()}</strong>
          </>
        ) : (
          <strong>TBA</strong>
        )}
      </div>
      <div className="event__body">
        <h3>{event.name}</h3>
        <p className="event__when">
          {event.start ? formatDate(event.start, true) : "Date to be announced"}
          {event.end && event.start && event.end.slice(0, 10) !== event.start.slice(0, 10) ? ` – ${formatDate(event.end)}` : ""}
        </p>
        {event.description ? <p>{event.description}</p> : null}
        <p className="tags">
          {event.kind ? <span className="tag">{event.kind.replace(/-/g, " ")}</span> : null}
          {event.tags.filter((t) => t.toLowerCase() !== event.kind?.replace(/-/g, " ").toLowerCase()).map((tag) => (
            <span className="tag" key={tag}>{tag}</span>
          ))}
          {event.points ? <span className="tag tag--accent">{event.points} pts</span> : null}
          {event.registration_required ? <span className="tag">Registration required</span> : null}
        </p>
      </div>
    </li>
  );
}

export function NewsCard({ item, compact = false }: { item: NewsItem; compact?: boolean }) {
  const date = new Date(`${item.date}T12:00:00Z`);
  return (
    <li className={`news-card news-card--${item.kind.toLowerCase()}`}>
      <p className="news-card__meta">
        <span className="news-card__kind">{item.kind}</span>
        <time dateTime={item.date}>{date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time>
      </p>
      <h3>{item.title}</h3>
      {!compact ? <p>{item.body}</p> : null}
      {item.link ? <a className="text-link" href={item.link.href}>{item.link.label} →</a> : null}
    </li>
  );
}

function airframes(snapshot: Snapshot): number {
  return snapshot.fleet.reduce((sum, f) => sum + f.aircraft_count, 0);
}

// ------------------------------------------------------------------ home

/** The home page's latest-flights box when vAMSYS has no accepted PIREP yet: never a placeholder flight. */
export const NO_FLIGHTS_YET = "No flights logged yet on the new airline. The first ones will appear here.";

/**
 * The home hero's sentence. Until the schedule has been compared with vAMSYS it is the planned schedule
 * and states no count (counts are claimed only once they read back). After that, route counts are
 * counted from routes with no end date, phrased across countries and territories (never "from
 * Indianapolis": many routes touch neither base).
 */
export function heroPitch(snapshot: Snapshot): string {
  const facts = networkFacts(snapshot);
  const baseList = bases(snapshot);
  const where = `${facts.routes} routes across ${facts.countries} countries and territories`;
  const based = baseList.length ? `, based at ${countWords(baseList.length, "Indianapolis airport", "Indianapolis airports")}` : "";
  const lead = "From the four-seat Citation Mustang to a 150-seat executive A380 and the 777F";
  return countsPublic(snapshot)
    ? `${lead}: ${facts.aircraftTypes} aircraft types, ${where}${based}, and one career path.`
    : `${lead}: the planned schedule for our new vAMSYS airline${based}, on one career path.`;
}

/**
 * "Fly a short hop to Midway in the morning and a 777F to Leipzig at night", from the schedule: the
 * shortest KTYQ-Midway route's block time when it has one, and the 777F clause only while a 777F route to
 * Leipzig exists.
 */
export function rangeLine(snapshot: Pick<Snapshot, "routes">): string {
  const midway = undatedRoutes(snapshot.routes)
    .filter((r) => r.from === "KTYQ" && r.to === "KMDW" && r.duration_min != null)
    .sort((a, b) => (a.duration_min ?? 0) - (b.duration_min ?? 0))[0];
  const hop = midway?.duration_min != null ? `Fly a ${midway.duration_min}-minute hop to Midway in the morning` : "Fly a short hop to Midway in the morning";
  const leipzig = snapshot.routes.some((r) => r.to === "EDDP" && r.types.includes("B77L"));
  return leipzig ? `${hop} and a 777F to Leipzig at night.` : `${hop}.`;
}

export function HomePage({ snapshot }: PageProps) {
  const { airline, stats, live, recent_flights: recent, fleet } = snapshot;
  const facts = networkFacts(snapshot);
  const total = facts.routes;
  const all = stats.all_time;
  const month = stats.last_30_days;
  // Memoised: a new array on every render would make the map redraw and refit (LiveMap's draw effect).
  const baseList = useMemo(() => bases(snapshot), [snapshot]);
  const e190 = FLEET_INFO.E190?.livery;
  const divisionCount = airline.divisions.length;
  const charterCount = snapshot.charters?.length ?? 0;

  return (
    <>
      <section className="hero">
        <div className="hero__inner">
          <div className="hero__copy">
            <p className="eyebrow eyebrow--on-ink">Fictional virtual airline for flight simulation · Indianapolis, Indiana</p>
            <h1>{airline.name}</h1>
            {airline.tagline ? <p className="hero__lede">{airline.tagline}</p> : null}
            <p className="hero__pitch">
              {heroPitch(snapshot)}
            </p>
            <div className="hero__actions">
              <JoinButton snapshot={snapshot} />
              <a className="button button--ghost" href={live.length ? "#/live" : "#/routes"}>
                {live.length ? `${live.length} ${live.length === 1 ? "flight" : "flights"} in the air` : "Explore the network"}
              </a>
            </div>
          </div>
          {/* Without bases there is nothing to list, and the panel would say "zero". */}
          {baseList.length ? (
            <aside className="hero__panel" aria-label={baseList.length === 1 ? "Our base" : `Our ${countWords(baseList.length, "base", "bases")}`}>
              <p className="hero__panel-title">{`${capital(countWords(baseList.length, "base", "bases"))}, one airline`}</p>
              {baseList.map((icao) => {
                const airport = snapshot.airports[icao];
                // Every route that starts or ends here, as on the destinations card (the KTYQ-KIND legs count for both).
                const routes = snapshot.routes.filter((r) => r.from === icao || r.to === icao).length;
                const types = fleet.filter((f) => baseFor(f.code) === icao).length;
                return (
                  <div key={icao} className="hero__base">
                    <strong>{icao}</strong>
                    <span>{airport?.name ?? icao}</span>
                    {countsPublic(snapshot) ? <span className="hero__base-facts">{types} types based here · {routes} routes</span> : null}
                  </div>
                );
              })}
              <p className="hero__panel-note">{icaoNote(baseList)}</p>
            </aside>
          ) : null}
        </div>
      </section>

      {/* Network counts only once the schedule has read back from vAMSYS; airline statistics whenever vAMSYS sends them. */}
      {all || countsPublic(snapshot) ? (
      <section className="stats" aria-label={all ? "Airline statistics from vAMSYS" : "Network at a glance"}>
        <div className="stats__inner">
          {all ? (
            <>
              {/* Flight statistics only while the gate is open (other pilots outnumber the founder). The all-time hours figure stays hidden: it may include transfer hours. */}
              <div className="stat"><span className="stat__value">{formatCompact(all.flights)}</span><span className="stat__label">Flights, all time</span></div>
              <div className="stat"><span className="stat__value">{formatNumber(snapshot.activity?.flights_30d ?? month?.flights ?? null)}</span><span className="stat__label">Flights, last 30 days</span></div>
              <div className="stat"><span className="stat__value">{formatNumber(snapshot.activity?.hours_30d ?? null)}</span><span className="stat__label">Hours, last 30 days</span></div>
              <div className="stat"><span className="stat__value">{all.average_landing_rate != null ? `${Math.abs(Math.round(all.average_landing_rate))}` : "—"}</span><span className="stat__label">Avg landing, fpm</span></div>
            </>
          ) : (
            <>
              <div className="stat"><span className="stat__value">{facts.aircraftTypes}</span><span className="stat__label">Aircraft types</span></div>
              <div className="stat"><span className="stat__value">{formatNumber(airframes(snapshot))}</span><span className="stat__label">Airframes</span></div>
              <div className="stat"><span className="stat__value">{facts.routes}</span><span className="stat__label">Scheduled routes</span></div>
              <div className="stat"><span className="stat__value">{facts.destinations}</span><span className="stat__label">Destinations</span></div>
              <div className="stat"><span className="stat__value">{facts.countries}</span><span className="stat__label">Countries and territories</span></div>
            </>
          )}
        </div>
        <p className="stats__source">{all ? "Statistics from vAMSYS, updated with every sync." : "Counted from the published schedule. Flight statistics appear once live vAMSYS data is connected."}</p>
      </section>
      ) : null}

      {charterCount ? (
        <section className="page">
          <p className="callout">{`Open and upcoming charters: ${boardPhrase(snapshot.charters ?? [])}. `}<a className="text-link" href="#/live">See the charter board</a></p>
        </section>
      ) : null}

      <ActivityFeed snapshot={snapshot} limit={4} upcomingOnly />

      <section className="page">
        <SectionHead eyebrow="Why Crossroads" title="An airline built like a real charter operator" />
        <ul className="reasons">
          <li>
            <h3>{baseList.length ? `${capital(countWords(baseList.length, "airport", "airports"))}, real logic` : "Real airports, real logic"}</h3>
            <p>Light and mid-size jets, from the Mustang to the Citation X, work from Indianapolis Executive. The Longitude and everything larger fly from Indianapolis International, the way a real operator would split it.</p>
          </li>
          <li>
            <h3>Business jet to freighter</h3>
            <p>{`${countsPublic(snapshot) ? `${facts.aircraftTypes} types` : "Business jets, airliners and freighters"}${divisionCount ? ` across ${countWords(divisionCount, "division", "divisions")}` : ""} on one schedule.`} {rangeLine(snapshot)}</p>
          </li>
          <li>
            <h3>A career you can see</h3>
            <p>{`${ladderPhrase(rankLadder(snapshot))}, earned with hours and accepted PIREPs.`} One logbook covers every aircraft you fly.</p>
          </li>
          <li>
            <h3>Briefed before you board</h3>
            {/* No booking claim while the schedule is still the plan (the join lede drops it too). */}
            <p>{`Every route has a Crew Tools briefing with live weather, runway winds, a fuel estimate and an approach card. ${countsPublic(snapshot) ? "Book on vAMSYS, dispatch with SimBrief, and Pegasus files the PIREP." : "Dispatch with SimBrief, and Pegasus files the PIREP."}`}</p>
          </li>
        </ul>
      </section>

      {airline.divisions.length ? (
        <section className="page">
          <SectionHead eyebrow={capital(countWords(divisionCount, "division", "divisions"))} title="Pick your flying" intro={`Every pilot can fly every division. Each route only offers the aircraft that suit it.${countsPublic(snapshot) ? ` Divisions share routes, so the counts add up to more than ${total}.` : ""}`} action={{ href: "#/services", label: "Divisions and services" }} />
          <ul className="division-grid">
            {airline.divisions.map((division, i) => {
              const types = fleet.filter((f) => division.fleets.includes(f.code));
              const routeCount = undatedRoutes(snapshot.routes).filter((r) => routeInDivision(r, division)).length;
              const service = SERVICES.find((s) => s.division === division.name);
              return (
                <li key={division.name} className="division" style={{ ["--accent" as string]: divisionColor(i) }}>
                  <p className="division__base">{divisionBaseLabel(division, fleet)}{countsPublic(snapshot) ? ` · ${routeCount} of ${total} routes` : ""}</p>
                  <h3>{division.name}</h3>
                  {division.summary ? <p className="division__summary">{division.summary}</p> : null}
                  <p className="division__types">{types.map((t) => <span key={t.code} className="chip">{shortName(t.name)}</span>)}</p>
                  <a className="text-link" href={service ? `#/services?d=${service.slug}` : `#/routes?division=${encodeURIComponent(division.name)}`}><span>Sample itinerary<span className="visually-hidden">: {division.name}</span> <span aria-hidden="true">→</span></span></a>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {e190 ? (
        <section className="livery-band">
          <div className="livery-band__inner">
            <div className="livery-band__copy">
              <p className="eyebrow eyebrow--on-ink">Our colours</p>
              <h2>White, charcoal and one orange line</h2>
              <p>Our livery is a clean white fuselage with a charcoal and signal-orange cheatline, and the crossroads mark on the tail: two routes meeting at Indianapolis.</p>
              <a className="text-link text-link--on-ink" href="#/fleet">See the fleet →</a>
            </div>
            <figure className="livery-band__figure">
              <img src={e190.src} alt={e190.alt} loading="lazy" width={1100} height={280} />
              <figcaption>E190 livery preview render</figcaption>
            </figure>
          </div>
        </section>
      ) : null}

      <section className="page page--split page--split-wide">
        <div>
          <SectionHead
            eyebrow={live.length ? "Right now" : "Where we fly"}
            title={live.length ? "On the map" : "The network"}
            action={{ href: live.length ? "#/live" : "#/routes", label: live.length ? "Full live board" : "All routes" }}
          />
          <LiveUnavailable snapshot={snapshot} />
          <LiveMap flights={live} airports={snapshot.airports} bases={baseList} routes={liveMapRoutes(snapshot)} divisions={airline.divisions} height={420} label={live.length ? "Live flights" : "Route network"} />
          {!live.length ? <MapLegend snapshot={snapshot} routes={snapshot.routes} /> : null}
          {/* Without flights yet, the schedule numbers stand in the latest-flights box instead. */}
          {recent.length || snapshot.source === "vamsys" ? <HomeNumbers snapshot={snapshot} /> : null}
        </div>
        <div>
          {live.length ? (
            <>
              <SectionHead eyebrow="In the air" title="Live flights" />
              <ul className="flight-list">
                {live.slice(0, 3).map((flight, i) => <FlightCard key={`${flight.callsign}-${i}`} flight={flight} snapshot={snapshot} />)}
              </ul>
            </>
          ) : null}
          {recent.length || snapshot.source === "vamsys"
            ? <SectionHead eyebrow="Just landed" title="Latest flights" />
            : <SectionHead eyebrow="Now forming" title="The schedule" />}
          {recent.length ? (
            <div className="table-wrap table-wrap--compact" tabIndex={0} role="region" aria-label="Recent flights">
              {/* Stacked into cards on phones, as on the Live page: four columns and the automation label are wider than a phone. The explicit roles keep it a table for assistive technology. */}
              <table className="table table--compact" role="table">
                <caption className="visually-hidden">Latest flights</caption>
                <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Flight</th><th scope="col" role="columnheader">Route</th><th scope="col" role="columnheader">Aircraft</th><th scope="col" className="num" role="columnheader">Landing</th></tr></thead>
                <tbody role="rowgroup">
                  {recent.slice(0, 6).map((r, i) => (
                    <tr key={`${r.callsign}-${i}`} role="row">
                      <td data-label="Flight" role="cell"><strong>{r.callsign ?? r.flight_number ?? "—"}</strong><span className="sub">{r.landed ? <Ago iso={r.landed} /> : ""}</span>{r.automation ? <AutomationLabel /> : null}</td>
                      <td data-label="Route" role="cell"><Leg from={r.from} to={r.to} snapshot={snapshot} /></td>
                      <td data-label="Aircraft" role="cell">{r.aircraft ?? "—"}</td>
                      <td data-label="Landing" className="num" role="cell">{r.landing_rate != null ? `${r.landing_rate} fpm` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : snapshot.source === "vamsys" ? (
            <p className="empty">{NO_FLIGHTS_YET}</p>
          ) : (
            <HomeNumbers snapshot={snapshot} />
          )}
        </div>
      </section>

      {NEWS.length ? (
        <section className="page">
          <SectionHead eyebrow="News & NOTAMs" title="From the ops desk" action={{ href: "#/news", label: "All news" }} />
          <ul className="news-grid">{NEWS.slice(0, 3).map((item) => <NewsCard key={item.title} item={item} />)}</ul>
        </section>
      ) : null}

      <section className="cta-band">
        <div className="cta-band__inner">
          <div>
            <h2>{FIRST_PILOTS}</h2>
            <p>{foundingLine(snapshot)}</p>
          </div>
          <div className="hero__actions">
            <JoinButton snapshot={snapshot} />
            {registrationOpen(snapshot) ? <a className="button button--ghost" href="#/pilots">{HOW_TO_JOIN}</a> : null}
          </div>
        </div>
      </section>
    </>
  );
}

function HomeNumbers({ snapshot }: PageProps) {
  const stats = networkStats(snapshot);
  const { longest } = stats;
  const place = (icao: string) => snapshot.airports[icao]?.name ?? icao;
  return (
    <ul className="home-numbers">
      {/* The stored route in its own direction, so the flight number matches the order of the airports. */}
      {longest ? <li><span>Longest leg</span><a href={routeHref(longest)}>{routeKey(longest)} {place(longest.from)} to {place(longest.to)} · {formatNumber(longest.distance_nm)} nm</a></li> : null}
      {/* Its route count only once the schedule has read back from vAMSYS. */}
      {stats.topAirports[0] ? <li><span>Busiest destination</span><a href={airportHref(stats.topAirports[0].label.split(" ")[0]!)}>{countsPublic(snapshot) ? `${stats.topAirports[0].label} · ${stats.topAirports[0].value} routes` : stats.topAirports[0].label}</a></li> : null}
      <li><span>Explore</span><a href="#/stats">Network stats</a> · <a href="#/destinations">All destinations</a> · <a href="#/plan">Plan a charter</a></li>
    </ul>
  );
}

function routeKey(route: { callsign: string | null; flight_number: string | null; from: string; to: string }): string {
  return route.callsign ?? route.flight_number ?? `${route.from}${route.to}`;
}

function icaoNote(baseList: string[]): string {
  return baseList.includes("KTYQ") && baseList.includes("KIND")
    ? "KTYQ takes light and mid-size jets, from the Mustang to the Citation X. KIND takes the Longitude, Gulfstreams, airliners and freighters."
    : "All operations from Indianapolis.";
}

// ------------------------------------------------------------------ live

export function LivePage({ snapshot }: PageProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const select = useCallback((index: number) => setSelected(index), []);
  const { live } = snapshot;
  const prelaunch = snapshot.source !== "vamsys";
  const baseList = useMemo(() => bases(snapshot), [snapshot]);
  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Live flights"
        lede={live.length
          ? <>{`${live.length} ${live.length === 1 ? "flight is" : "flights are"} in progress. Positions as of `}<Ago iso={snapshot.generated_at} />.</>
          : prelaunch
            ? "Live tracking switches on once the vAMSYS data connection is enabled. Until then, here's the network you can fly."
            : "No flights are in progress right now. Here's where we fly."}
      />
      <section className="page">
        <LiveUnavailable snapshot={snapshot} />
        <LiveMap flights={live} airports={snapshot.airports} bases={baseList} routes={liveMapRoutes(snapshot)} divisions={snapshot.airline.divisions} height={520} onSelect={select} />
        {!live.length ? <MapLegend snapshot={snapshot} routes={snapshot.routes} /> : null}
        {live.length ? (
          <div className="table-wrap">
            {/* Stacked into cards on phones: the explicit roles keep it a table for assistive technology. */}
            <table className="table" role="table">
              <caption className="visually-hidden">Flights in progress</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Flight</th><th scope="col" role="columnheader">Route</th><th scope="col" role="columnheader">Aircraft</th><th scope="col" role="columnheader">Phase</th>
                  <th scope="col" className="num" role="columnheader">Altitude</th><th scope="col" className="num" role="columnheader">Speed</th><th scope="col" role="columnheader">Progress</th><th scope="col" role="columnheader">ETA</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {live.map((f, i) => (
                  <tr key={`${f.callsign}-${i}`} role="row" className={selected === i ? "is-selected" : undefined}>
                    <td data-label="Flight" role="cell"><strong>{f.callsign ?? f.flight_number ?? "—"}</strong>{f.automation ? <AutomationLabel /> : null}{f.pilot ? <span className="sub">{f.rank ? `${f.rank} ` : ""}{f.pilot}</span> : null}</td>
                    <td data-label="Route" role="cell"><Leg from={f.from} to={f.to} snapshot={snapshot} /></td>
                    <td data-label="Aircraft" role="cell">{f.aircraft ?? "—"}{f.registration ? <span className="sub">{f.registration}</span> : null}</td>
                    <td data-label="Phase" role="cell">{f.phase ?? "—"}</td>
                    <td data-label="Altitude" className="num" role="cell">{formatFeet(f.altitude_ft)}</td>
                    <td data-label="Speed" className="num" role="cell">{f.groundspeed_kt != null ? `${f.groundspeed_kt} kt` : "—"}</td>
                    <td data-label="Progress" role="cell"><Progress flight={f} />{f.remaining_nm != null ? <span className="sub">{formatNumber(f.remaining_nm)} nm to go</span> : null}</td>
                    <td data-label="ETA" role="cell">{f.eta ? formatDate(f.eta, true) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="fineprint">{AUTOMATION_DISCLOSURE}</p>
        <LeaderboardLink snapshot={snapshot} />
      </section>
      <CharterBoard snapshot={snapshot} />
      <ActivityFeed snapshot={snapshot} limit={8} />
    </>
  );
}

/**
 * The activity feed (feed.ts): "Now and recent" and "Coming up", each list with its own heading and left
 * out when it is empty, and nothing at all when both are. The Live page shows both lists. Home shows only
 * "Coming up" (`upcomingOnly`): its live cards and latest-flights table already show the flights.
 */
export function ActivityFeed({ snapshot, limit, upcomingOnly = false }: { snapshot: Snapshot; limit: number; upcomingOnly?: boolean }) {
  const names = Object.fromEntries(snapshot.fleet.map((f) => [f.code, shortName(f.name)]));
  const feed = activityFeed(snapshot, new Date(), (code) => names[code] ?? code);
  const recent = upcomingOnly ? [] : feed.recent.slice(0, limit);
  const upcoming = feed.upcoming.slice(0, limit);
  if (!recent.length && !upcoming.length) return null;
  const list = (items: FeedItem[]) => (
    <ul className="ticks">
      {items.map((item, i) => <li key={`${item.kind}-${i}`}>{item.text}{item.automation ? <AutomationLabel /> : null}</li>)}
    </ul>
  );
  return (
    <section className={recent.length && upcoming.length ? "page page--split" : "page"}>
      {recent.length ? <div><SectionHead eyebrow="Activity" title="Now and recent" />{list(recent)}</div> : null}
      {upcoming.length ? <div><SectionHead eyebrow="Activity" title="Coming up" />{list(upcoming)}</div> : null}
    </section>
  );
}

/** The way to #/leaderboard from the Live and Careers pages: only while its gate is open and the snapshot carries the board. */
export function LeaderboardLink({ snapshot }: PageProps) {
  if (!snapshot.gates?.leaderboard || !snapshot.leaderboard) return null;
  return <p className="callout">The pilots flying the most in the last 30 days are on the <a href="#/leaderboard">leaderboard</a>.</p>;
}

// ------------------------------------------------------------------ charter board

const UTC_WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** A moment in UTC, the way the charter board writes it: "1 Dec, 18:00 UTC". */
function utcWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : `${UTC_WHEN.format(date)} UTC`;
}

/** When a board charter can be booked, in UTC, or null when it carries no dates. */
export function charterWindow(charter: Pick<Charter, "start" | "end">): string | null {
  if (!charter.start && !charter.end) return null;
  const from = charter.start ? utcWhen(charter.start) : "now";
  return charter.end ? `Bookable ${from} to ${utcWhen(charter.end)}` : `Bookable from ${from}`;
}

function CharterCard({ charter, snapshot }: { charter: Charter; snapshot: Snapshot }) {
  const names = Object.fromEntries(snapshot.fleet.map((f) => [f.code, shortName(f.name)]));
  const when = charterWindow(charter);
  return (
    <li className="mini-card">
      <p className="eyebrow">{charter.kind === "empty_leg" ? "Empty leg" : "Charter"}</p>
      <h3 className="h3">{charter.callsign ?? charter.flight_number ?? "Charter"} <Leg from={charter.from} to={charter.to} snapshot={snapshot} /></h3>
      <ul className="ticks">
        {charter.distance_nm != null ? <li>{`${formatNumber(charter.distance_nm)} nm`}</li> : null}
        {charter.types.length ? (
          <li>{charter.types.map((code, i) => <span key={code}>{i ? ", " : ""}<a href={typeHref(code)}>{names[code] ?? code}</a></span>)}</li>
        ) : null}
        {when ? <li>{when}</li> : null}
        {charter.departure_time ? <li>{`Departs ${charter.departure_time}Z`}</li> : null}
        {/* Only a charter has a client; the remark is the fictional, generic one from the route. */}
        {charter.kind === "charter" && charter.remarks ? <li>{`Fictional client: ${charter.remarks}`}</li> : null}
      </ul>
    </li>
  );
}

/**
 * "Open and upcoming charters": the board's charters and their empty legs, open now or within the
 * look-ahead window, open ones first (the sync's order). Nothing at all while there are none.
 */
export function CharterBoard({ snapshot }: PageProps) {
  const charters = snapshot.charters ?? [];
  if (!charters.length) return null;
  return (
    <section className="page" id="charters">
      <SectionHead eyebrow="Charter board" title="Open and upcoming charters" />
      <ul className="two-up day-one">
        {charters.map((charter, i) => <CharterCard key={`${charter.callsign ?? `${charter.from}-${charter.to}`}-${i}`} charter={charter} snapshot={snapshot} />)}
      </ul>
      <p className="fineprint">Charters are fictional trips for flight simulation. Book them in Phoenix like any route while they are listed.</p>
    </section>
  );
}

// ------------------------------------------------------------------ fleet

const KIND: Record<string, string> = {
  pax: "Passenger",
  cargo: "Freighter",
  "pax-cargo": "Passenger & cargo",
  "pax-containers": "Passenger",
  "cargo-containers": "Freighter",
};

const isFreighter = (t: FleetType) => t.type === "cargo" || t.type === "cargo-containers";

function FleetCard({ type, snapshot, accent }: { type: FleetType; snapshot: Snapshot; accent: string }) {
  const info = FLEET_INFO[type.code];
  const base = baseFor(type.code);
  const routes = snapshot.routes.filter((r) => r.types.includes(type.code)).length;
  const sim = snapshot.airline.sim_aircraft?.[type.code];
  const tonnes = payloadTonnes(type.max_cargo, type.weight_unit);
  // With neither a livery render nor a photo the media area is a slim strip with the code.
  const media = info?.livery ? " fleet-card__media--livery" : type.image ? "" : " fleet-card__media--empty";
  return (
    <li className="fleet-card" id={`type-${type.code}`}>
      <div className={`fleet-card__media${media}`} style={{ ["--accent" as string]: accent }}>
        {info?.livery ? (
          <img src={info.livery.src} alt={info.livery.alt} loading="lazy" />
        ) : type.image ? (
          <img src={type.image} alt={type.name} loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span className="fleet-card__code" aria-hidden="true">{type.code}</span>
        )}
        {info?.livery ? <span className="fleet-card__badge">Crossroads livery</span> : null}
      </div>
      <div className="fleet-card__body">
        {/* The role already says what kind of aircraft it is; the kind word stands in when there is none. */}
        <p className="eyebrow">{type.code}{info ? ` · ${info.role}` : type.type ? ` · ${KIND[type.type] ?? type.type}` : ""}</p>
        <h3><a className="card-link" href={typeHref(type.code)}>{type.name}</a></h3>
        {info ? <p className="fleet-card__blurb">{info.blurb}</p> : null}
        <dl className="specs specs--4">
          {isFreighter(type)
            ? <div><dt>Payload</dt><dd>{tonnes != null ? <>{formatNumber(tonnes)}<span className="specs__unit"> t</span></> : "—"}</dd></div>
            : <div><dt>Seats</dt><dd>{formatNumber(type.max_pax)}</dd></div>}
          <div><dt>Range</dt><dd>{info ? <>{formatNumber(info.range_nm)}<span className="specs__unit"> nm</span></> : "—"}</dd></div>
          <div><dt>Cruise</dt><dd>{info ? <>{info.cruise_kt}<span className="specs__unit"> kt</span></> : "—"}</dd></div>
          <div><dt>Routes</dt><dd>{routes}</dd></div>
        </dl>
        <p className="fleet-card__row">
          <span className={`tag tag--base tag--${base.toLowerCase()}`}>Base {base}</span>
          {type.registrations.map((r) => <span key={r} className="reg">{r}</span>)}
        </p>
        {sim ? <p className="sim-aircraft"><span>Fly it in MSFS 2024</span>{sim}</p> : null}
        <p className="fleet-card__links">
          {/* Label, hidden words and arrow share one inner span, so the flex link sets one ordinary space before the arrow. */}
          <a className="text-link" href={typeHref(type.code)}><span>Specs and routes<span className="visually-hidden"> for the {type.name}</span> <span aria-hidden="true">→</span></span></a>
          <a className="text-link" href={`#/routes?type=${encodeURIComponent(type.code)}`}><span>On the map<span className="visually-hidden">: {type.name} routes</span> <span aria-hidden="true">→</span></span></a>
        </p>
        {type.image && type.image_attribution && !info?.livery ? (
          <p className="credit">Photo: {type.image_link ? <a href={type.image_link} rel="noopener">{type.image_attribution}</a> : type.image_attribution}</p>
        ) : null}
      </div>
    </li>
  );
}

/** The id of a fleet division heading, for the page's Jump to buttons. */
export const fleetGroupId = (title: string) => `fleet-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export function FleetPage({ snapshot }: PageProps) {
  const [baseFilter, setBaseFilter] = useState<"" | "KTYQ" | "KIND">("");
  const total = airframes(snapshot);
  const divisions = snapshot.airline.divisions;
  const groups: { title: string; summary: string | null; index: number; types: FleetType[] }[] = divisions.length
    ? divisions.map((d, index) => ({
        title: d.name, summary: d.summary, index,
        // Keep the order the division lists its aircraft in (smallest to largest), not alphabetical.
        types: snapshot.fleet.filter((f) => d.fleets.includes(f.code)).sort((a, b) => d.fleets.indexOf(a.code) - d.fleets.indexOf(b.code)),
      }))
    : [{ title: "Fleet", summary: null, index: 0, types: snapshot.fleet }];
  const unassigned = divisions.length ? snapshot.fleet.filter((f) => !divisionFor(snapshot, f.code)) : [];
  if (unassigned.length) groups.push({ title: "Other aircraft", summary: null, index: groups.length, types: unassigned });
  const ktyq = snapshot.fleet.filter((f) => baseFor(f.code) === "KTYQ").length;
  const seats = snapshot.fleet.filter((f) => !isFreighter(f)).reduce((s, f) => s + (f.max_pax ?? 0) * f.aircraft_count, 0);
  // The groups that have types after the base filter, each with the types it shows.
  const shown = groups
    .map((group) => ({ ...group, types: group.types.filter((t) => !baseFilter || baseFor(t.code) === baseFilter) }))
    .filter((group) => group.types.length > 0);
  // Fleet totals (types, airframes, seats, types per base and division) only once the fleet and
  // schedule have read back from vAMSYS; each type's own figures are on its card.
  const counted = countsPublic(snapshot);

  return (
    <>
      <PageHeader eyebrow="Fleet" title="From Mustang to 777F" lede={counted
        ? `${snapshot.fleet.length} aircraft types and ${formatNumber(total)} airframes, every one registered N…CR. Light and mid-size aircraft live at Indianapolis Executive, everything larger at Indianapolis International.`
        : "The planned fleet for our new vAMSYS airline, every airframe registered N…CR. Light and mid-size aircraft live at Indianapolis Executive, everything larger at Indianapolis International."}>
        {counted ? (
          <dl className="header-facts">
            <div><dt>Types</dt><dd>{snapshot.fleet.length}</dd></div>
            <div><dt>At KTYQ</dt><dd>{ktyq}</dd></div>
            <div><dt>At KIND</dt><dd>{snapshot.fleet.length - ktyq}</dd></div>
            <div><dt>Passenger seats</dt><dd>{formatNumber(seats)}</dd></div>
          </dl>
        ) : null}
      </PageHeader>
      <section className="page">
        {snapshot.unavailable.includes("aircraft") ? <p className="callout">Airframe counts could not be refreshed this time.</p> : null}
        <div className="chips" role="group" aria-label="Filter by base">
          {(["", "KTYQ", "KIND"] as const).map((b) => (
            <button key={b || "all"} type="button" className="chip-button" aria-pressed={baseFilter === b} onClick={() => setBaseFilter(b)}>
              {b ? `${b} · ${snapshot.airports[b]?.name ?? b}` : "Both bases"}
            </button>
          ))}
        </div>
        {/* Jumps to the division headings: buttons, not #id links, which the hash router would read as pages. */}
        {shown.length > 1 ? (
          <div className="chips" role="group" aria-label="Jump to">
            {/* Seen only: the group's name says it. It tells these buttons apart from the base filter above. */}
            <span className="chips__label" aria-hidden="true">Jump to</span>
            {shown.map((group) => <button key={group.title} type="button" className="chip-button" onClick={() => jumpTo(document.getElementById(fleetGroupId(group.title)))}>{group.title}</button>)}
          </div>
        ) : null}
        {shown.map((group) => {
          const types = group.types;
          const accent = divisionColor(group.index);
          return (
            <div key={group.title} className="fleet-group">
              <div className="fleet-group__head">
                <h2 id={fleetGroupId(group.title)} tabIndex={-1}><DivisionDot index={group.index} />{group.title}</h2>
                {counted ? <span className="tag">{types.length} {types.length === 1 ? "type" : "types"}</span> : null}
              </div>
              {group.summary ? <p className="muted fleet-group__summary">{group.summary}</p> : null}
              <ul className="fleet-grid">
                {types.map((type) => <FleetCard key={type.code} type={type} snapshot={snapshot} accent={accent} />)}
              </ul>
            </div>
          );
        })}
        <p className="fineprint fleet-note">
          Range and cruise are rounded Crossroads planning figures for flight simulation, not manufacturer data. Always dispatch with SimBrief.
          Livery images are preview renders of Crossroads paint schemes for the simulator. Aircraft names are used only to identify the simulator models we fly.
        </p>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ routes

export function RoutesPage({ snapshot }: PageProps) {
  const divisions = snapshot.airline.divisions;
  const baseList = bases(snapshot);
  const facts = networkFacts(snapshot);
  const [query, setQuery] = useState("");
  const [type, setType] = useState(() => {
    const wanted = hashParam("type");
    return snapshot.fleet.some((f) => f.code === wanted) ? wanted : "";
  });
  const [base, setBase] = useState(() => {
    const wanted = hashParam("base");
    return baseList.includes(wanted) || wanted === POINT_TO_POINT ? wanted : "";
  });
  const [divisionName, setDivisionName] = useState(() => {
    const wanted = hashParam("division");
    return divisions.some((d) => d.name === wanted) ? wanted : "";
  });
  const [selectedAirport, setSelectedAirport] = useState<string | null>(() => {
    const wanted = hashParam("airport").toUpperCase();
    return snapshot.routes.some((r) => r.from === wanted || r.to === wanted) ? wanted : null;
  });
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);
  const division = divisions.find((d) => d.name === divisionName);
  const types = useMemo(
    () => [...new Set(snapshot.routes.filter((r) => routeInDivision(r, division)).flatMap((r) => r.types))].sort(),
    [snapshot.routes, division],
  );
  const shown = useMemo(() => filterRoutes(snapshot.routes, query, type, division, base, baseList), [snapshot.routes, query, type, division, base, baseList]);
  const names = Object.fromEntries(snapshot.fleet.map((f) => [f.code, f.name]));
  const longest = shown.reduce((max, r) => Math.max(max, r.distance_nm ?? 0), 0);
  // Keep the explorer selection valid when filters remove the airport.
  const airportInView = selectedAirport && shown.some((r) => r.from === selectedAirport || r.to === selectedAirport) ? selectedAirport : null;
  const tableRoutes = airportInView ? shown.filter((r) => r.from === airportInView || r.to === airportInView) : shown;
  const airportsServed = new Set(shown.flatMap((r) => [r.from, r.to])).size;
  // How many routes and airports a view holds only once the schedule has read back from vAMSYS: the
  // list is the planned schedule until then, and its size is not stated.
  const counted = countsPublic(snapshot);
  const listCount = `${tableRoutes.length} ${tableRoutes.length === 1 ? "route" : "routes"}`;
  const listTitle = counted
    ? (airportInView ? `${listCount} serving ${airportInView}` : `${listCount} shown`)
    : (airportInView ? `Routes serving ${airportInView}` : "Routes shown");

  const chooseDivision = (name: string) => {
    setDivisionName(name);
    if (type && !snapshot.routes.some((r) => r.types.includes(type) && routeInDivision(r, divisions.find((d) => d.name === name)))) setType("");
    const hash = name ? `#/routes?division=${encodeURIComponent(name)}` : "#/routes";
    window.history.replaceState(null, "", hash);
  };

  return (
    <>
      <PageHeader eyebrow="Route explorer" title={counted ? `${facts.routes} routes across ${facts.countries} countries and territories` : "The planned Crossroads schedule"} lede={`Choose any airport on the map or in the list to see its routes as great circles, then pick a route for distance, block time and the aircraft that fly it. ${counted && (snapshot.airline.pilot_login_url || snapshot.airline.join_url) ? "Every route can be booked in the vAMSYS pilot portal and has a Crew Tools briefing." : "Every route has a Crew Tools briefing."}`} />
      <section className="page">
        {divisions.length ? (
          <div className="chips" role="group" aria-label="Filter by division">
            <button type="button" className="chip-button" aria-pressed={!divisionName} onClick={() => chooseDivision("")}>All divisions</button>
            {divisions.map((d, i) => (
              <button key={d.name} type="button" className="chip-button" aria-pressed={divisionName === d.name} onClick={() => chooseDivision(d.name)}>
                <DivisionDot index={i} />{d.name}
              </button>
            ))}
          </div>
        ) : null}
        <form className="filters filters--top" role="search" onSubmit={(e) => e.preventDefault()}>
          <label>
            <span>Search</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ICAO or flight number" autoComplete="off" />
          </label>
          <label>
            <span>Base</span>
            <select value={base} onChange={(e) => setBase(e.target.value)}>
              <option value="">{`${baseList.length === 2 ? "Both bases" : "All bases"} and point-to-point`}</option>
              {baseList.map((b) => <option key={b} value={b}>{b} · {snapshot.airports[b]?.name ?? b}</option>)}
              <option value={POINT_TO_POINT}>Point-to-point (away from base)</option>
            </select>
          </label>
          <label>
            <span>Aircraft</span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {types.map((t) => <option key={t} value={t}>{names[t] ? `${names[t]} (${t})` : t}</option>)}
            </select>
          </label>
        </form>
        <dl className="route-summary" aria-live="polite">
          {counted ? <div><dt>Routes shown</dt><dd>{shown.length}</dd></div> : null}
          {counted ? <div><dt>Airports</dt><dd>{airportsServed}</dd></div> : null}
          <div><dt>Longest</dt><dd>{longest ? `${formatNumber(longest)} nm` : "—"}</dd></div>
        </dl>
        {/* The list sits below the map: the button jumps there and moves focus to its heading. */}
        <button type="button" className="text-link text-link--button" onClick={() => jumpTo(document.getElementById("route-list"))}>{counted ? `Jump to the ${listCount}` : "Jump to the route list"}</button>
        <h2 className="visually-hidden">Route explorer</h2>
        <div className="explorer">
          <div className="explorer__map">
            <ExploreMap
              routes={shown}
              airports={snapshot.airports}
              bases={baseList}
              divisions={divisions}
              selectedAirport={airportInView}
              selectedRoute={selectedRoute}
              onAirportClick={(icao) => { setSelectedAirport((cur) => (cur === icao ? null : icao)); setSelectedRoute(null); }}
              onRouteClick={setSelectedRoute}
              onClearSelection={() => { setSelectedAirport(null); setSelectedRoute(null); }}
              height={520}
              label="Route explorer map"
              describedBy="explorer-keys"
              markerRole="button"
            />
            <MapLegend snapshot={snapshot} routes={shown} />
            <p className="fineprint kbd-hint" id="explorer-keys">Keyboard: Tab to an airport on the map, arrow keys to move between airports, Enter or Space to select, Escape to clear.</p>
          </div>
          <ExplorerPanel snapshot={snapshot} routes={shown} selected={airportInView} onSelect={setSelectedAirport} selectedRoute={selectedRoute} onRoute={setSelectedRoute} />
        </div>
        <div className="table-title">
          <h2 className="h3" id="route-list" tabIndex={-1}>{listTitle}</h2>
          {airportInView ? <button type="button" className="button button--small button--quiet" onClick={() => { setSelectedAirport(null); setSelectedRoute(null); }}>Show all</button> : null}
        </div>
        <RouteTable routes={tableRoutes} snapshot={snapshot} caption={airportInView ? `Routes serving ${airportInView}` : "Routes shown"} totals={counted} />
        <p className="fineprint">Distances are great-circle. Block times are schedule estimates; your SimBrief OFP has the real figure for the day's winds.</p>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ fly with us (recruitment landing and join flow)

/** The v2 type order (KTYQ types, then KIND types): the join page names the first and last type present. */
const TYPE_ORDER = ["C510", "PRM1", "LJ35", "C25C", "E55P", "H25B", "C680", "C750", "P46T", "M600", "C700", "GLF6", "GA7C", "GLEX", "BCS3", "A346", "A388", "E175", "E190", "B752", "A306", "MD11", "B77L"];

/** "Fly charters from Indianapolis, from the Citation Mustang to the 777F": the smallest and largest types the fleet has. */
export function joinTitle(snapshot: Pick<Snapshot, "fleet">): string {
  const present = TYPE_ORDER.flatMap((code) => snapshot.fleet.filter((f) => f.code === code));
  const first = present[0];
  const last = present[present.length - 1];
  return first && last && first !== last ? `Fly charters from Indianapolis, from the ${shortName(first.name)} to the ${shortName(last.name)}` : "Fly charters from Indianapolis";
}

/**
 * The join page's lede. Until the schedule has been compared with what vAMSYS holds, it is the planned
 * schedule: no count, and nothing says "book". After that, counts come from the routes with no end date,
 * phrased across countries and territories and "based at" the bases (many routes touch neither base).
 */
export function joinLede(snapshot: Snapshot): string {
  const facts = networkFacts(snapshot);
  const baseList = bases(snapshot);
  const based = baseList.length ? `, based at ${countWords(baseList.length, "Indianapolis airport", "Indianapolis airports")}` : "";
  const counts = `${facts.aircraftTypes} aircraft types and ${facts.routes} routes across ${facts.countries} countries and territories${based}.`;
  return countsPublic(snapshot)
    ? `${FREE} ${counts} Book on vAMSYS, track with Pegasus.`
    : `${FREE} The planned schedule for our new vAMSYS airline${based}.`;
}

/** Shown until registration opens (registrationOpen). */
export const REGISTRATION_CLOSED =
  `Crossroads is brand new, and its sign-up page on vAMSYS isn't taking new pilots yet. When it opens, the ${REGISTER_LABEL} buttons on this site will go straight to it.`;

/** Step 4's body: neutral until auto-acceptance is proven on the new airline (features.auto_accept). */
export function pirepBody(snapshot: Pick<Snapshot, "airline">): string {
  return hasFeature(snapshot, "auto_accept")
    ? "Pegasus files your PIREP when you shut down. A comment is optional. A PIREP that trips no review rule is accepted automatically; a flagged one waits for a quick check by a person."
    : "Pegasus files your PIREP when you shut down, and it appears in Phoenix with its status. A comment is optional.";
}

interface JoinStep {
  title: string;
  tool: string;
  body: string;
  tips: string[];
  link?: { href: string; label: string };
  join?: boolean;
}

/**
 * Four steps from sign-up to the first PIREP. Every clause that depends on something the new airline
 * does not have yet (the rules link, auto-approval, the Phoenix ACARS page, a tour, auto-acceptance)
 * appears only once it exists. `join` marks the step that carries the registration status.
 */
export function joinSteps(snapshot: Snapshot): JoinStep[] {
  const rules = rulesUrl(snapshot.airline);
  const starter = TOURS.find((t) => t.starter && (!t.requires || hasFeature(snapshot, t.requires)));
  const firstFlightText = hasFeature(snapshot, "first_charter")
    ? "Open Start Here under Documents, then register for the First Charter tour under Events and book CRX149."
    : starter
      ? `Book the first leg of the ${starter.name} tour, or any route from KTYQ. If Phoenix shows you somewhere else, use Jumpseat first.`
      : "Book any route from KTYQ. If Phoenix shows you somewhere else, use Jumpseat first.";
  return [
    {
      title: "Register",
      tool: "vAMSYS",
      body: `Create your pilot account on vAMSYS: your name, email and a password, then accept the Crossroads rules${rules ? " (read them first: link below)" : ""}.${hasFeature(snapshot, "auto_approval") ? " No staff approval needed." : ""} vAMSYS gives you a CRX pilot ID.`,
      tips: [
        "Already fly for another airline on vAMSYS? Sign in with that account instead of making a new one: vAMSYS allows one account per person",
        "From then on you sign in to Phoenix, the vAMSYS pilot portal",
      ],
      ...(rules ? { link: { href: rules, label: "Crossroads rules on vAMSYS" } } : {}),
      join: true,
    },
    {
      title: "Install Pegasus ACARS",
      tool: "Pegasus",
      body: `${pegasusDownload(hasFeature(snapshot, "acars_page"))} On MSFS it needs FSUIPC and its WASM module. Start Pegasus before engine start and keep it running to the gate.`,
      tips: [
        "Pegasus lists Crossroads only once you hold a booking, so book first, then open it",
        "For setup help, see the vAMSYS Pegasus ACARS guide linked below",
      ],
      link: { href: PEGASUS_URL, label: "Pegasus ACARS guide (vAMSYS docs)" },
    },
    {
      title: "Pick your first flight",
      tool: "Phoenix",
      body: `${firstFlightText} ${BOOKING_RULE}`,
      tips: [
        "Book before you fly: without a booking, a flight can't be added to your logbook afterwards",
        "To start somewhere else, use Jumpseat in Phoenix first. Never reposition the aircraft in the simulator",
        "Use the Network page here to plan by division, base or aircraft",
      ],
    },
    {
      title: "Fly it and file it",
      tool: "SimBrief and Pegasus",
      body: pirepBody(snapshot),
      tips: [
        "Once: link your Navigraph account, which is your SimBrief login, under My vAMSYS Account → Social, Online & 3rd Party",
        "Start cold and dark at a parking spot at the departure airport, and generate your OFP from the booking",
        "Fuel policy: 45 minutes final reserve, always",
        "Stabilised by 1,000 ft in cloud and 500 ft visual, or go around",
        "No slew, time acceleration or in-flight refuelling",
        "Your hours and accepted PIREPs count toward your rank",
        "If a PIREP shows Reply Needed, answer the staff comment in Phoenix first: until you do, you can't start another flight",
      ],
    },
  ];
}

/**
 * FAQ answer: the types in every edition of MSFS 2024 (defaultSimTypes, the Standard edition's) and,
 * once the schedule has read back from vAMSYS, how many routes they fly, counted from the schedule.
 */
export function addOnAnswer(snapshot: Snapshot, defaults: FleetType[]): string {
  const names = listJoin(defaults.map((f) => shortName(f.name)));
  const routes = routesForTypes(snapshot, defaults).length;
  const one = defaults.length === 1;
  const flies = countsPublic(snapshot) ? ` and ${one ? "flies" : "between them fly"} ${routes} of our ${networkFacts(snapshot).routes} routes` : "";
  return `Not to start. The ${names} ${one ? "comes" : "come"} with every edition of MSFS 2024${flies}. For every other type, the fleet page names the model we use${everyModelNamed(snapshot) ? "" : " where it is settled"}, and any model of the same type works.`;
}

/**
 * Whether the fleet page names a simulator model for every type. A type whose model is on hold reads
 * "<type> add-on (model to be confirmed)", so the copy says "most types" while any is.
 */
export function everyModelNamed(snapshot: Pick<Snapshot, "airline" | "fleet">): boolean {
  const sim = snapshot.airline.sim_aircraft ?? {};
  return snapshot.fleet.every((f) => {
    const label = sim[f.code] ?? "";
    return label.trim() !== "" && !/to be confirmed/i.test(label);
  });
}

/** "2 charters and 1 empty leg": the charter board's charters and empty legs, counted apart. */
export function boardPhrase(charters: readonly Pick<Charter, "kind">[]): string {
  const legs = charters.filter((c) => c.kind === "empty_leg").length;
  const trips = charters.length - legs;
  return [
    ...(trips ? [`${trips} ${trips === 1 ? "charter" : "charters"}`] : []),
    ...(legs ? [`${legs} ${legs === 1 ? "empty leg" : "empty legs"}`] : []),
  ].join(" and ");
}

/** The suggested first flight (explore.ts firstFlight): the starter tour's first leg, from the schedule. */
export function FirstFlightCard({ first, snapshot }: { first: FirstFlight; snapshot: Snapshot }) {
  const { route, tour, defaults } = first;
  const key = routeKey(route);
  const one = defaults.length === 1;
  return (
    <li className="mini-card">
      <h3 className="h3">Your first flight</h3>
      <p><strong>{key}</strong> <Leg from={route.from} to={route.to} snapshot={snapshot} /> · {formatNumber(route.distance_nm)} nm · {formatDuration(route.duration_min)}</p>
      <ul className="ticks">
        {defaults.length ? <li>{`No add-on needed: the ${listJoin(defaults.map((f) => shortName(f.name)))} ${one ? "comes" : "come"} with MSFS 2024 and ${one ? "flies" : "fly"} this route.`}</li> : null}
        <li>{`It's leg 1 of the ${tour.name} tour. Register for the tour under Events in Phoenix first, then book the leg from the tour page.`}</li>
        <li>{`It departs from ${route.from}. If Phoenix shows you somewhere else, use Jumpseat first.`}</li>
      </ul>
      <a className="text-link" href={routeHref(route)}><span>Route details and SimBrief link<span className="visually-hidden">: {key}</span> <span aria-hidden="true">→</span></span></a>
    </li>
  );
}

/** "What you get on day one": each card only while what it describes exists; none at all when none does. */
export function DayOneCards({ snapshot }: PageProps) {
  const defaults = defaultSimTypes(snapshot);
  const first = hasFeature(snapshot, "first_charter") ? null : firstFlight(snapshot);
  const charters = snapshot.charters ?? [];
  const longitude = snapshot.fleet.some((f) => f.code === "C700") && /Premium Deluxe/.test(snapshot.airline.sim_aircraft?.C700 ?? "");
  const cards: ReactNode[] = [];
  if (defaults.length) {
    const one = defaults.length === 1;
    cards.push(
      <li key="own" className="mini-card">
        <h3 className="h3">Fly what you own</h3>
        <p>{`The ${listJoin(defaults.map((f) => shortName(f.name)))} ${one ? "comes" : "come"} with every edition of Microsoft Flight Simulator 2024${countsPublic(snapshot) ? `, and ${one ? "it flies" : "between them they fly"} ${routesForTypes(snapshot, defaults).length} of our ${networkFacts(snapshot).routes} routes` : ""}.`}{longitude ? " The Citation Longitude comes with the Premium Deluxe and Aviator editions." : ""}</p>
      </li>,
    );
  }
  if (first) cards.push(<FirstFlightCard key="first" first={first} snapshot={snapshot} />);
  if (hasFeature(snapshot, "rank_transfer")) {
    cards.push(
      <li key="rank" className="mini-card">
        <h3 className="h3">Bring your rank</h3>
        <p>Flying at another vAMSYS airline? You can start as Captain if your vAMSYS record meets Captain's requirements.</p>
      </li>,
    );
  }
  if (charters.length) {
    cards.push(
      <li key="charters" className="mini-card">
        <h3 className="h3">Open and upcoming charters</h3>
        <p>{`${boardPhrase(charters)} open for booking now or within 72 hours.`} <a href="#/live">See them on the Live page</a>.</p>
      </li>,
    );
  }
  if (!cards.length) return null;
  return (
    <section className="page">
      <SectionHead eyebrow="Day one" title="What you get on day one" />
      <ul className="two-up day-one">{cards}</ul>
    </section>
  );
}

export function PilotsPage({ snapshot }: PageProps) {
  const { airline } = snapshot;
  const open = registrationOpen(snapshot);
  const defaults = defaultSimTypes(snapshot);
  const discord = airline.discord_url && hasFeature(snapshot, "discord") ? airline.discord_url : null;
  const remark = hasFeature(snapshot, "remark_notam");
  const steps = joinSteps(snapshot);
  const faqs: { q: string; a: ReactNode }[] = [
    { q: "Do I need real-world flying experience?", a: "No. Bring your simulator and a willingness to fly by the book." },
    ...(defaults.length ? [{ q: "Do I need add-on aircraft?", a: addOnAnswer(snapshot, defaults) }] : []),
    { q: "Which simulators can I use?", a: `Any simulator Pegasus ACARS supports (the vAMSYS Pegasus guide keeps the current list). Our aircraft recommendations are for MSFS 2024: the fleet page names the model we use for ${everyModelNamed(snapshot) ? "each type" : "most types"}, and any model of the same type you own works.` },
    { q: "Can I fly the big jets straight away?", a: "Yes. Every route is open to every pilot. Ranks recognise experience by hours and accepted PIREPs. They don't lock you out of aircraft." },
    { q: "Where does each flight start?", a: "Light and mid-size jets (Mustang, Premier IA, CJ4, Learjet 35A, Phenom 300E, Hawker 800XP, Citation Sovereign+, Citation X) work from Indianapolis Executive, KTYQ. Everything larger works from Indianapolis International, KIND. The Piper M500 turboprop flies the shorter executive routes, up to about 800 nm, but not the mountain fields. The Piper M600 flies only its own hop, between Westfield-Barnes and Hartford." },
    { q: "Can I fly offline?", a: "Yes. Every flight Pegasus tracks counts, online or offline." },
    { q: "Do I have to fly on VATSIM?", a: `Online or offline, your choice. If you fly online, use your CRX callsign${remark ? `, put ${VATSIM_REMARKS} in your flight plan remarks` : ""} and follow the VATSIM Code of Conduct. Among other things it says “Pilots shall monitor their flights at all times” (B3(a)) and “Only unaltered speech is permitted to be transmitted” (A14(d)). No pausing while connected. If you must step away: “If it becomes necessary to leave a pilot connection unattended, the account holder should disconnect from the network. When operating under active air traffic control, a pilot may step away for a short period of time with express permission from air traffic control” (B3(b)).` },
    { q: "Where do I get help once I'm flying?", a: `Questions about a booking, a PIREP or your rank: ${discord ? "ask in the Discord or " : ""}add a comment on your PIREP in Phoenix; staff read comments when they look at the queue. Most answers are in the pilot handbook here.` },
    { q: "Is my name shown on this site?", a: <>No. The site shows flights by callsign. The leaderboard shows your pilot ID (for example CRX0042) only if you ask us to list it, and nothing else about you; see the <a href="#/privacy">privacy page</a>.</> },
    { q: "Is this a real airline?", a: "No. Crossroads Executive & Charter is a fictional virtual airline for flight simulation. It doesn't sell flights and isn't connected to any real operator." },
  ];

  return (
    <>
      <PageHeader eyebrow="Fly with us" title={joinTitle(snapshot)} lede={joinLede(snapshot)}>
        <div className="hero__actions">
          {open ? <JoinButton snapshot={snapshot} /> : null}
          {airline.pilot_login_url ? <a className="button button--ghost" href={airline.pilot_login_url} rel="noopener">Existing pilots: log in</a> : null}
          {discord ? <a className="button button--ghost" href={discord} rel="noopener">{DISCORD_LABEL}</a> : null}
        </div>
      </PageHeader>

      <section className="page">
        {open ? null : (
          <p className="callout">
            <strong>Registration isn't open yet.</strong> {REGISTRATION_CLOSED} Until then, <a href="#/routes">explore the network</a>, plan your first flight and read the <a href="#/handbook">pilot handbook</a>.
          </p>
        )}
        <div className="mini-card">
          <h2 className="h3">A new airline</h2>
          <p>{newAirlineNote(snapshot)}</p>
          <p><strong>{JOIN_TERMS}</strong></p>
        </div>
      </section>

      <DayOneCards snapshot={snapshot} />

      <section className="page">
        <SectionHead eyebrow="How to join" title="From sign-up to your first PIREP" />
        <ol className="walkthrough">
          {steps.map((step, i) => (
            <li key={step.title} className="walkthrough__step">
              <span className="walkthrough__num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <p className="eyebrow">{step.tool}</p>
                <h2>{step.title}</h2>
                <p>{step.body}</p>
                <ul className="ticks">{step.tips.map((t) => <li key={t}>{t}</li>)}</ul>
                {step.join ? (
                  open && airline.join_url
                    ? <p><a className="text-link" href={airline.join_url} rel="noopener">Crossroads sign-up page on vAMSYS&nbsp;↗</a></p>
                    : <p className="fineprint">Not open yet: see the note at the top of this page.</p>
                ) : null}
                {step.link ? <a className="text-link" href={step.link.href} rel="noopener" target="_blank">{step.link.label}&nbsp;↗<span className="visually-hidden"> (opens in a new tab)</span></a> : null}
              </div>
            </li>
          ))}
        </ol>
        <p className="callout">
          Before your first flight, read the <a href="#/handbook">pilot handbook</a>: callsigns, flight-number blocks, fuel policy and what we expect on landing. Then look at the <a href="#/careers">career ladder</a>.
        </p>
      </section>

      {bases(snapshot).length ? (
        <section className="page">
          <SectionHead eyebrow="Home base" title={`Indianapolis, ${countWords(bases(snapshot).length, "airport", "airports")}`} />
          <ul className="hub-list">
            {bases(snapshot).map((icao) => {
              const airport = snapshot.airports[icao];
              const here = snapshot.fleet.filter((f) => baseFor(f.code) === icao);
              return (
                <li key={icao} className="hub">
                  <h3>{icao}{airport ? <span className="hub__name">{airport.name}</span> : null}</h3>
                  <p className="hub__airports">{icao === "KTYQ" ? "Light and mid-size aircraft" : "Large-cabin jets, airliners and freighters"}</p>
                  <p className="division__types">{here.map((t) => <span key={t.code} className="chip">{shortName(t.name)}</span>)}</p>
                  <a className="text-link" href={airportHref(icao)}>{icao} airport page →</a>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="page page--narrow">
        <SectionHead eyebrow="Questions" title="Before you register" />
        <div className="faq">
          {faqs.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
        <p className="fineprint">{DISCLOSURE}</p>
      </section>
    </>
  );
}
