import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Crew, CrewRunway, Route, Snapshot } from "./data";
import { countsPublic, formatDuration, formatNumber, formatWeight, hasFeature, loadCrew, routeDivision, undatedRoutes } from "./data";
import { FLEET_INFO, PEGASUS_URL, baseFor, pegasusDownload } from "./content";
import { ExploreMap } from "./ExploreMap";
import { divisionColor } from "./LiveMap";
import type { Bar, FitStatus, FleetSuggestion, RouteSortKey, SearchEntry } from "./explore";
import {
  MORE_COUNTRIES,
  SEARCH_EVENT,
  airportHref,
  airportSummary,
  briefingCard,
  briefingRunways,
  buildSearchIndex,
  destinationBlurb,
  destinationGroups,
  distanceNm,
  download,
  initialCourse,
  isFreighterType,
  jumpTo,
  moveSearchActive,
  networkStats,
  onwardLegs,
  routeHref,
  routeKey,
  routeOtherEnd,
  routesForType,
  ringCentre,
  runwayStrips,
  scheduleCsv,
  search,
  searchStatus,
  servedAirports,
  setMeta,
  simbriefUrl,
  sortRoutes,
  sortRoutesBy,
  suggestFleet,
  typeHref,
} from "./explore";
import { countWords, numberWord } from "./html-facts";
import { DivisionDot, JoinButton, Leg, MapLegend, PageHeader, SectionHead, bases, registrationOpen, shortName } from "./pages";
import type { PageProps } from "./pages";

const SITE = "Crossroads Executive & Charter";

// ------------------------------------------------------------------ shared

const CREW_TTL_MS = 20 * 60_000;
let crewPromise: Promise<Crew> | null = null;
let crewAt = 0;

/**
 * The one crew.json request the pages share (route, airport and resources pages and Crew Tools), kept
 * for 20 minutes so a page left open picks up newer weather. A failed request is forgotten, so the next
 * page, or Try again, asks again.
 */
export function sharedCrew(loader: () => Promise<Crew> = loadCrew, now: () => number = Date.now): Promise<Crew> {
  if (crewPromise && now() - crewAt > CREW_TTL_MS) crewPromise = null;
  if (!crewPromise) {
    crewAt = now();
    const request: Promise<Crew> = loader().catch((e) => {
      if (crewPromise === request) crewPromise = null;
      throw e;
    });
    crewPromise = request;
  }
  return crewPromise;
}

export interface CrewState {
  crew: Crew | null;
  /** True once the request has failed, so a page can say so instead of loading for ever. */
  failed: boolean;
}

/** crew.json (runways + weather) loads once, only on pages that need it. */
export function useCrew(): CrewState {
  const [state, setState] = useState<CrewState>({ crew: null, failed: false });
  useEffect(() => {
    let alive = true;
    sharedCrew().then(
      (crew) => { if (alive) setState({ crew, failed: false }); },
      () => { if (alive) setState({ crew: null, failed: true }); },
    );
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** What the airport page says where its runway table would be, when it has no runways to list. */
export function runwayNote(crew: Crew | null, failed: boolean): string {
  if (crew) return "No runway data on file for this airport.";
  return failed ? "Runway data is unavailable right now. Try again later." : "Loading runway data…";
}

/**
 * Whether a media query matches, kept up to date. The first render already has the answer, so a
 * phone gets its layout without a flash; with no window (the server-rendered page tests) it is false.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function bookingAvailable(snapshot: Pick<Snapshot, "airline">): boolean {
  return countsPublic(snapshot) && !!(snapshot.airline.pilot_login_url || snapshot.airline.join_url);
}

/** Booking opens only after the schedule and a pilot portal link have both been verified. */
function bookUrl(snapshot: Snapshot): string {
  return bookingAvailable(snapshot) ? snapshot.airline.pilot_login_url ?? snapshot.airline.join_url! : "#/pilots";
}

function typeNames(snapshot: Snapshot): Record<string, string> {
  return Object.fromEntries(snapshot.fleet.map((f) => [f.code, f.name]));
}

function TypeLinks({ codes, snapshot }: { codes: string[]; snapshot: Snapshot }) {
  const names = typeNames(snapshot);
  return (
    <span className="type-list">
      {codes.map((t) => <a key={t} href={typeHref(t)} title={names[t] ?? t}>{t}</a>)}
    </span>
  );
}

/** The phone view of a route list: one two-line link per route; its page has booking, briefing and SimBrief. */
export function RouteRows({ routes, snapshot, focus }: { routes: Route[]; snapshot: Snapshot; focus?: string }) {
  const divisions = snapshot.airline.divisions;
  const baseList = bases(snapshot);
  return (
    <ol className="route-rows">
      {routes.map((r) => {
        const d = routeDivision(r, divisions);
        const key = routeKey(r);
        const other = routeOtherEnd(r, focus, baseList);
        const name = snapshot.airports[other]?.name ?? other;
        return (
          <li key={key}>
            <a className="route-row" href={routeHref(r)} data-row-link="">
              <span>{d >= 0 ? <DivisionDot index={d} /> : null}<strong>{key}</strong> {r.from} <span aria-hidden="true">→</span> <span className="visually-hidden">to </span>{r.to}</span>
              <span className="route-row__facts">{r.distance_nm != null ? `${formatNumber(r.distance_nm)} nm` : "—"} · {formatDuration(r.duration_min)}</span>
              <span className="route-row__name" title={name}>{name}</span>
              <span className="route-row__division">{d >= 0 ? divisions[d]!.name : ""}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

const ROUTE_PAGE = 25;

const SORT_COLUMNS: { key: RouteSortKey; label: string; num?: boolean }[] = [
  { key: "flight", label: "Flight" },
  { key: "from", label: "From" },
  { key: "to", label: "To" },
  { key: "distance", label: "Distance", num: true },
  { key: "block", label: "Block", num: true },
];

/**
 * A route list in one default order (departures from the page's airport, or from the bases, first;
 * then shortest first), 25 at a time. Phones get two-line rows, wider screens a table whose columns
 * sort. The count starts again at 25 whenever the set of routes changes. With `totals` false (the
 * Routes page while the schedule is still planned, countsPublic) the pager never states the list's
 * length: the routes are shown, their number is not.
 */
export function RouteTable({ routes, snapshot, caption, focus, omitType, totals = true }: { routes: Route[]; snapshot: Snapshot; caption: string; focus?: string; omitType?: string; totals?: boolean }) {
  const divisions = snapshot.airline.divisions;
  const narrow = useMediaQuery("(max-width: 700px)");
  const [sort, setSort] = useState<{ key: RouteSortKey | "default"; dir: "asc" | "desc" }>({ key: "default", dir: "asc" });
  // Keyed on the routes themselves, not the array: callers filter afresh on every render.
  const setKey = routes.map(routeKey).join();
  const [paging, setPaging] = useState({ key: setKey, count: ROUTE_PAGE });
  // A different set starts again at 25, also when an earlier set comes back (state adjusted in render).
  if (paging.key !== setKey) setPaging({ key: setKey, count: ROUTE_PAGE });
  const wrap = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  const ordered = useMemo(() => {
    const byDefault = sortRoutes(routes, focus ? [focus] : bases(snapshot));
    return sort.key === "default" ? byDefault : sortRoutesBy(byDefault, sort.key, sort.dir);
  }, [routes, focus, snapshot, sort]);
  const total = ordered.length;
  const shown = Math.min(total, paging.key === setKey ? paging.count : ROUTE_PAGE);
  // After "Show more" or "Show all", focus moves to the first row that was added.
  useEffect(() => {
    const index = focusRow.current;
    if (index === null) return;
    focusRow.current = null;
    wrap.current?.querySelectorAll<HTMLElement>("[data-row-link]")[index]?.focus();
  }, [shown]);
  if (!total) return <p className="empty">No routes match.</p>;
  const showUpTo = (count: number) => {
    focusRow.current = shown;
    setPaging({ key: setKey, count });
  };
  const sortBy = (key: RouteSortKey) => setSort((cur) => ({ key, dir: cur.key === key && cur.dir === "asc" ? "desc" : "asc" }));
  const visible = ordered.slice(0, shown);
  const aircraftLabel = omitType ? "Other aircraft" : "Aircraft";
  return (
    <div ref={wrap}>
      {narrow ? <RouteRows routes={visible} snapshot={snapshot} focus={focus} /> : (
        <div className="table-wrap table-wrap--routes">
          <table className="table table--routes">
            <caption className="visually-hidden">{caption}</caption>
            <thead>
              <tr>
                {SORT_COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} scope="col" className={c.num ? "num" : undefined} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <button type="button" className="th-sort" onClick={() => sortBy(c.key)}>{c.label}{active ? <span aria-hidden="true">{sort.dir === "asc" ? " ↑" : " ↓"}</span> : null}</button>
                    </th>
                  );
                })}
                <th scope="col">{aircraftLabel}</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const d = routeDivision(r, divisions);
                const key = routeKey(r);
                const types = omitType ? r.types.filter((t) => t !== omitType) : r.types;
                return (
                  <tr key={key}>
                    <td data-label="Flight">
                      <a className="row-link" href={routeHref(r)} data-row-link="">{d >= 0 ? <DivisionDot index={d} /> : null}{key}</a>
                      {r.kind === "cargo" ? <span className="tag tag--cargo">Cargo</span> : null}
                      <span className="sub">{d >= 0 ? divisions[d]!.name : ""}</span>
                    </td>
                    {[r.from, r.to].map((icao, i) => {
                      const name = snapshot.airports[icao]?.name;
                      return (
                        <td key={i} data-label={i ? "To" : "From"}>
                          {icao === focus ? <strong>{icao}</strong> : <a href={airportHref(icao)}><strong>{icao}</strong></a>}
                          <span className="sub" title={name}>{name}</span>
                        </td>
                      );
                    })}
                    <td data-label="Distance" className="num">{r.distance_nm != null ? `${formatNumber(r.distance_nm)} nm` : "—"}</td>
                    <td data-label="Block" className="num">{formatDuration(r.duration_min)}</td>
                    <td data-label={aircraftLabel}>{types.length ? <TypeLinks codes={types} snapshot={snapshot} /> : "—"}</td>
                    <td data-label="Actions" className="row-actions">
                      <span>
                        <a className="text-link" href={routeHref(r)}>Details<span className="visually-hidden"> for {key}</span></a>
                        {r.callsign ? <a className="text-link" href={`#/crew?route=${encodeURIComponent(r.callsign)}`}>Brief<span className="visually-hidden"> {r.callsign}</span></a> : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="route-more">
        <p>{totals ? `Showing ${shown} of ${total}` : shown < total ? `Showing the first ${shown}` : "Showing every route"}</p>
        {shown < total ? (
          <>
            <button type="button" className="button button--quiet" onClick={() => showUpTo(shown + ROUTE_PAGE)}>{totals || total - shown >= ROUTE_PAGE ? `Show ${Math.min(ROUTE_PAGE, total - shown)} more` : "Show the rest"}</button>
            <button type="button" className="button button--quiet" onClick={() => showUpTo(total)}>{totals ? `Show all ${total}` : "Show all"}</button>
          </>
        ) : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ explorer panel (used on the Network page)

export function ExplorerPanel({ snapshot, routes, selected, onSelect, selectedRoute, onRoute }: {
  snapshot: Snapshot;
  routes: Route[];
  selected: string | null;
  onSelect: (icao: string | null) => void;
  selectedRoute: string | null;
  onRoute: (key: string | null) => void;
}) {
  const airports = useMemo(() => servedAirports({ routes, airports: snapshot.airports }), [routes, snapshot.airports]);
  const summary = selected ? airportSummary({ ...snapshot, routes }, selected) : null;
  const route = selectedRoute ? routes.find((r) => routeKey(r) === selectedRoute) : undefined;
  const names = typeNames(snapshot);
  return (
    <aside className="explorer__panel" aria-label="Route explorer">
      <label className="explorer__pick">
        <span>Airport</span>
        <select value={selected ?? ""} onChange={(e) => { onSelect(e.target.value || null); onRoute(null); }}>
          <option value="">Choose an airport</option>
          {airports.map((a) => <option key={a.icao} value={a.icao}>{a.icao} · {a.airport?.name ?? a.icao} ({a.routes})</option>)}
        </select>
      </label>
      {route ? (
        <div className="explorer__route">
          <p className="eyebrow">Selected route</p>
          <h3>{routeKey(route)} <Leg from={route.from} to={route.to} snapshot={snapshot} /></h3>
          <dl className="mini-facts">
            <div><dt>Distance</dt><dd>{formatNumber(route.distance_nm)} nm</dd></div>
            <div><dt>Block</dt><dd>{formatDuration(route.duration_min)}</dd></div>
            <div><dt>Types</dt><dd>{route.types.length}</dd></div>
          </dl>
          <p className="explorer__types">{route.types.map((t) => <a key={t} className="chip" href={typeHref(t)}>{shortName(names[t] ?? t)}</a>)}</p>
          <p className="explorer__actions">
            <a className="button button--small" href={routeHref(route)}>Route details</a>
            <a className="button button--small button--quiet" href={bookUrl(snapshot)} rel="noopener">{bookingAvailable(snapshot) ? "Book on vAMSYS" : "How to join"}</a>
          </p>
        </div>
      ) : null}
      <div className="explorer__airport">
        {summary ? (
          <>
            <p className="eyebrow">{summary.isBase ? "Crossroads base" : summary.airport?.country ?? "Destination"}</p>
            <h3>{summary.icao} <span className="muted">{summary.airport?.name}</span></h3>
          </>
        ) : null}
        {/* The live region is in the page with or without an airport, so the first airport chosen is announced too. */}
        <p className={summary ? "muted" : "visually-hidden"} role="status">{summary ? `${summary.routes.length} ${summary.routes.length === 1 ? "route" : "routes"} in this view${summary.fromBase ? ` · ${formatNumber(summary.fromBase.nm)} nm from ${summary.fromBase.base}` : ""}` : ""}</p>
        {summary ? (
          <>
            <ul className="explorer__list">
              {summary.routes.sort((a, b) => (a.distance_nm ?? 0) - (b.distance_nm ?? 0)).map((r) => {
                const key = routeKey(r);
                return (
                  <li key={key}>
                    <button type="button" className="explorer__item" aria-pressed={key === selectedRoute} onClick={() => onRoute(key === selectedRoute ? null : key)}>
                      <strong>{key}</strong>
                      <span>{r.from} → {r.to}</span>
                      <span className="muted">{formatNumber(r.distance_nm)} nm · {formatDuration(r.duration_min)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <a className="text-link" href={airportHref(summary.icao)}>{summary.icao} destination page →</a>
          </>
        ) : (
          <p className="explorer__hint">Pick an airport here or on the map to see every route from it, drawn as great circles. Choose a route for distance, block time and the types that fly it.</p>
        )}
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------ destinations index

/** On phones, with no filter, the United States group opens with its busiest airports. */
const US_FIRST = 12;

const destGroupId = (title: string) => `dest-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

/** The Destinations page's search and link-preview description: no count while the schedule is planned (countsPublic). */
export function destinationsDescription(snapshot: Pick<Snapshot, "routes" | "airports" | "airline">): string {
  if (!countsPublic(snapshot)) return "Every airport on the planned Crossroads schedule, with runways, routes and the aircraft that fly them.";
  const airports = servedAirports({ routes: undatedRoutes(snapshot.routes), airports: snapshot.airports }).length;
  return `All ${airports} airports on the Crossroads schedule, with runways, routes and the aircraft that fly them.`;
}

export function DestinationsPage({ snapshot }: PageProps) {
  const [query, setQuery] = useState("");
  const [usExpanded, setUsExpanded] = useState(false);
  const narrow = useMediaQuery("(max-width: 700px)");
  const usList = useRef<HTMLUListElement>(null);
  const focusAdded = useRef(false);
  // The airports of the routes with no end date, as every count on the site.
  const list = useMemo(() => servedAirports({ routes: undatedRoutes(snapshot.routes), airports: snapshot.airports }), [snapshot]);
  const baseList = bases(snapshot);
  const baseCount = list.filter(({ icao }) => baseList.includes(icao)).length;
  // No count of airports or destinations until the schedule has read back from vAMSYS.
  const counted = countsPublic(snapshot);
  const q = query.trim().toLowerCase();
  const shown = list.filter(({ icao, airport }) => !q || [icao, airport?.iata, airport?.name, airport?.country].some((v) => v?.toLowerCase().includes(q)));
  const groups = destinationGroups(list, shown);
  const description = destinationsDescription(snapshot);
  useEffect(() => setMeta(`Destinations · ${SITE}`, description), [description]);
  const lede = counted
    ? `${list.length - baseCount} destinations${baseCount ? ` plus our ${countWords(baseCount, "Indianapolis base", "Indianapolis bases")}` : ""}. Every airport Crossroads flies to, built from the published schedule. Each one has a page with its runways, every route that serves it and eligible aircraft.`
    : `Every airport on the planned schedule for our new vAMSYS airline${baseCount ? `, our ${countWords(baseCount, "Indianapolis base", "Indianapolis bases")} included` : ""}. Each one has a page with its runways, every route that serves it and the aircraft that fly them.`;
  const status = counted
    ? `${shown.length} of ${list.length} airports`
    : q ? `${shown.length} ${shown.length === 1 ? "airport matches" : "airports match"}` : "";
  // After "Show all", focus moves to the first airport that was added.
  useEffect(() => {
    if (!focusAdded.current) return;
    focusAdded.current = false;
    usList.current?.querySelectorAll<HTMLElement>("a")[US_FIRST]?.focus();
  }, [usExpanded]);
  return (
    <>
      <PageHeader eyebrow="Destinations" title={counted ? `${list.length} airports on the schedule` : "Airports on the planned schedule"} lede={lede} />
      <section className="page">
        <form className="filters filters--top" role="search" onSubmit={(e) => e.preventDefault()}>
          <label>
            <span>Find an airport</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ICAO, IATA, name or country" autoComplete="off" />
          </label>
        </form>
        <p className="filters__count" role="status">{status}</p>
        {/* Jumps to the group headings: buttons, not #id links, which the hash router would read as pages. */}
        {groups.length ? (
          <div className="chips" role="group" aria-label="Jump to">
            {groups.map((g) => <button key={g.title} type="button" className="chip-button" onClick={() => jumpTo(document.getElementById(destGroupId(g.title)))}>{g.title}</button>)}
          </div>
        ) : null}
        <ExploreMap routes={snapshot.routes} airports={snapshot.airports} bases={baseList} divisions={snapshot.airline.divisions} onAirportClick={(icao) => { window.location.hash = airportHref(icao); }} height={380} label="Map of destinations; select an airport to open its page" />
        <MapLegend snapshot={snapshot} routes={snapshot.routes} />
        {groups.length ? groups.map((group) => {
          const us = group.title === "United States";
          const more = group.title === MORE_COUNTRIES;
          const cut = us && narrow && !q && !usExpanded && group.items.length > US_FIRST;
          return (
            <div key={group.title} className="dest-group">
              <h2 id={destGroupId(group.title)} tabIndex={-1}>{group.title}{counted ? <> <span className="tag">{group.items.length}</span></> : null}</h2>
              <ul className="dest-grid" ref={us ? usList : undefined}>
                {(cut ? group.items.slice(0, US_FIRST) : group.items).map(({ icao, airport, routes }) => {
                  // An airport's route count only once the schedule has read back; its page lists the routes.
                  const meta = [
                    ...(more ? [airport?.country ?? "Other"] : []),
                    ...(counted ? [`${routes} ${routes === 1 ? "route" : "routes"}`] : []),
                    ...(airport?.base ? ["base"] : []),
                  ].join(" · ");
                  return (
                    <li key={icao}>
                      <a className="dest-card" href={airportHref(icao)}>
                        <strong>{icao}{airport?.iata ? <span className="muted"> / {airport.iata}</span> : null}</strong>
                        <span>{airport?.name ?? icao}</span>
                        {meta ? <span className="dest-card__meta">{meta}</span> : null}
                      </a>
                    </li>
                  );
                })}
              </ul>
              {cut ? (
                <p className="dest-more">
                  <button type="button" className="button button--quiet" onClick={() => { focusAdded.current = true; setUsExpanded(true); }}>{counted ? `Show all ${group.items.length}` : "Show all"}</button>
                </p>
              ) : null}
            </div>
          );
        }) : <p className="empty">No airports match “{query}”.</p>}
      </section>
    </>
  );
}

// ------------------------------------------------------------------ one airport

export function AirportPage({ snapshot, icao }: PageProps & { icao: string }) {
  const { crew, failed } = useCrew();
  const summary = airportSummary(snapshot, icao);
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);
  const names = typeNames(snapshot);
  const divisionNames = snapshot.airline.divisions.map((d) => d.name);
  // The lede doubles as the link-preview description, so it states no count while the schedule is planned.
  const blurb = summary.routes.length ? destinationBlurb(summary, divisionNames, (c) => shortName(names[c] ?? c), countsPublic(snapshot)) : "";
  const a = summary.airport;
  useEffect(() => {
    if (summary.routes.length) setMeta(`${icao} ${a?.name ?? ""} · Destinations · ${SITE}`, blurb);
  }, [icao, a?.name, blurb, summary.routes.length]);
  if (!summary.routes.length) return <NotFoundPage snapshot={snapshot} what={`airport ${icao}`} />;
  const wx = crew?.airports[icao];
  const runways = wx?.runways ?? [];
  return (
    <>
      <PageHeader eyebrow={summary.isBase ? "Crossroads base" : `Destination · ${a?.country ?? ""}`} title={`${icao} · ${a?.name ?? icao}`} lede={blurb}>
        <dl className="header-facts">
          <div><dt>Routes</dt><dd>{summary.routes.length}</dd></div>
          <div><dt>Connects to</dt><dd>{summary.partners.length}</dd></div>
          <div><dt>Aircraft types</dt><dd>{summary.types.length}</dd></div>
          <div><dt>{summary.fromBase ? `From ${summary.fromBase.base}` : "IATA"}</dt><dd>{summary.fromBase ? `${formatNumber(summary.fromBase.nm)} nm` : a?.iata ?? "—"}</dd></div>
        </dl>
      </PageHeader>
      <section className="page page--split page--split-wide">
        <div className="split__aside">
          <ExploreMap routes={summary.routes} airports={snapshot.airports} bases={bases(snapshot)} divisions={snapshot.airline.divisions} selectedAirport={icao} selectedRoute={selectedRoute} onRouteClick={setSelectedRoute} onClearSelection={() => setSelectedRoute(null)} onAirportClick={(other) => { if (other !== icao) window.location.hash = airportHref(other); }} height={420} label={`Routes serving ${icao}`} />
          <p className="fineprint">Select a route line to highlight it, or another airport to open its page.</p>
          <MapLegend snapshot={snapshot} routes={summary.routes} />
        </div>
        <div>
          <SectionHead eyebrow="Airfield" title="Runways" />
          {runways.length ? <RunwayTable icao={icao} runways={runways} /> : <p className="muted">{runwayNote(crew, failed)}</p>}
          {runways[0]?.elevation_ft != null ? <p className="fineprint">Field elevation about {formatNumber(Math.round(runways[0].elevation_ft))} ft. Runway data from OurAirports (public domain); always use current charts in the simulator.</p> : null}
          {wx?.metar ? (
            <>
              <SectionHead eyebrow="Weather" title="Latest METAR" />
              <code className="metar">{wx.metar.raw}</code>
              <p className="fineprint">As of the last data refresh. Full weather, runway winds and approach cards are in <a href={`#/crew`}>Crew Tools</a>.</p>
            </>
          ) : null}
          <SectionHead eyebrow="Fleet" title="Aircraft serving this airport" />
          <p className="explorer__types">{summary.types.map((t) => <a key={t} className="chip" href={typeHref(t)}>{shortName(names[t] ?? t)}</a>)}</p>
        </div>
      </section>
      <section className="page">
        <SectionHead eyebrow="Schedule" title={`Routes serving ${icao}`} action={{ href: `#/routes`, label: "Whole network" }} />
        <RouteTable routes={summary.routes} snapshot={snapshot} focus={icao} caption={`Routes serving ${icao}`} />
      </section>
    </>
  );
}

/** An airport's runways: one row per strip ("05R/23L"), each end's true heading under the name. */
export function RunwayTable({ icao, runways }: { icao: string; runways: CrewRunway[] }) {
  return (
    <div className="table-scroll"><table className="table table--compact">
      <caption className="visually-hidden">{`Runways at ${icao}`}</caption>
      <thead><tr><th scope="col">Runway</th><th scope="col" className="num">Length</th><th scope="col" className="num">Width</th><th scope="col">Surface</th></tr></thead>
      <tbody>
        {runwayStrips(runways).map((s) => (
          <tr key={s.key}>
            <td><strong>{s.label}</strong>{s.headings ? <span className="sub">{s.headings}</span> : null}</td>
            <td className="num">{s.length_ft ? `${formatNumber(Math.round(s.length_ft))} ft` : "—"}</td>
            <td className="num">{s.width_ft ? `${formatNumber(Math.round(s.width_ft))} ft` : "—"}</td>
            <td>{surfaceName(s.surface)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function surfaceName(code: string | null): string {
  if (!code) return "—";
  const c = code.toUpperCase();
  if (c.startsWith("ASP") || c.includes("ASPH")) return "Asphalt";
  if (c.startsWith("CON")) return "Concrete";
  if (c.startsWith("GRV") || c.startsWith("GRAV")) return "Gravel";
  if (c.startsWith("TURF") || c.startsWith("GRS")) return "Grass";
  return code;
}

// ------------------------------------------------------------------ one aircraft type

export function TypePage({ snapshot, code }: PageProps & { code: string }) {
  const type = snapshot.fleet.find((f) => f.code === code);
  const info = FLEET_INFO[code];
  const routes = useMemo(() => routesForType(snapshot, code), [snapshot, code]);
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);
  const base = baseFor(code);
  // A link preview carries no route count until the schedule has read back from vAMSYS.
  const desc = type ? `${type.name} (${code}) at Crossroads: ${info?.role ?? "fleet type"}, based ${base}${countsPublic(snapshot) ? `, ${routes.length} routes` : ""}${info ? `, ${formatNumber(info.range_nm)} nm planning range` : ""}.` : "";
  useEffect(() => {
    if (type) setMeta(`${type.name} · Fleet · ${SITE}`, desc);
  }, [type, desc]);
  if (!type) return <NotFoundPage snapshot={snapshot} what={`aircraft type ${code}`} />;
  const divisionIndex = snapshot.airline.divisions.findIndex((d) => d.fleets.includes(code));
  const freighter = isFreighterType(type);
  const sim = snapshot.airline.sim_aircraft?.[code];
  const destinations = new Set(routes.flatMap((r) => [r.from, r.to]));
  const longest = routes[0];
  const accent = divisionColor(Math.max(0, divisionIndex));
  const fleetOrder = snapshot.fleet.map((f) => f.code);
  const idx = fleetOrder.indexOf(code);
  const prev = snapshot.fleet[(idx - 1 + fleetOrder.length) % fleetOrder.length]!;
  const next = snapshot.fleet[(idx + 1) % fleetOrder.length]!;
  // The ring sits where the type flies: its base, unless none of its routes touch the base.
  const ringAt = ringCentre(base, routes);
  return (
    <>
      <PageHeader eyebrow={`Fleet · ${code}${divisionIndex >= 0 ? ` · ${snapshot.airline.divisions[divisionIndex]!.name}` : ""}`} title={type.name} lede={info?.blurb}>
        <dl className="header-facts">
          <div><dt>{freighter ? "Payload" : "Seats"}</dt><dd>{freighter ? formatWeight(type.max_cargo, type.weight_unit) : formatNumber(type.max_pax)}</dd></div>
          <div><dt>Planning range</dt><dd>{info ? `${formatNumber(info.range_nm)} nm` : "—"}</dd></div>
          <div><dt>Routes</dt><dd>{routes.length}</dd></div>
          <div><dt>Base</dt><dd>{base}</dd></div>
        </dl>
      </PageHeader>
      {info?.livery ? (
        <section className="page">
          <figure className="type-livery" style={{ ["--accent" as string]: accent }}>
            <img src={info.livery.src} alt={info.livery.alt} width={1100} height={280} />
            <figcaption>Crossroads livery preview render</figcaption>
          </figure>
        </section>
      ) : null}
      <section className="page page--split page--split-wide">
        <div className="split__aside">
          <SectionHead eyebrow="Reach" title={info ? `${formatNumber(info.range_nm)} nm from ${ringAt}` : "Routes flown"} />
          <ExploreMap routes={routes} airports={snapshot.airports} bases={bases(snapshot)} divisions={snapshot.airline.divisions} ring={info ? { icao: ringAt, nm: info.range_nm, label: `${shortName(type.name)} planning range from ${ringAt}: ${formatNumber(info.range_nm)} nm` } : null} selectedRoute={selectedRoute} onRouteClick={setSelectedRoute} onAirportClick={(icao) => { window.location.hash = airportHref(icao); }} height={440} label={`Planning range ring and routes for the ${type.name}`} />
          <MapLegend snapshot={snapshot} routes={routes} />
          <p className="fineprint">The dashed ring is the rounded Crossroads planning range from {ringAt}, still air, for simulation planning only. Winds, weights and reserves change it on the day.</p>
        </div>
        <div>
          <SectionHead eyebrow="Specifications" title="At a glance" />
          <table className="table table--compact spec-table">
            <caption className="visually-hidden">{`${type.name} at a glance`}</caption>
            <tbody>
              <tr><th scope="row">Type code</th><td>{code}</td></tr>
              <tr><th scope="row">Role</th><td>{info?.role ?? "—"}</td></tr>
              <tr><th scope="row">Division</th><td>{divisionIndex >= 0 ? <a href={`#/routes?division=${encodeURIComponent(snapshot.airline.divisions[divisionIndex]!.name)}`}><DivisionDot index={divisionIndex} />{snapshot.airline.divisions[divisionIndex]!.name}</a> : "—"}</td></tr>
              <tr><th scope="row">Base</th><td><a href={airportHref(base)}>{base} · {snapshot.airports[base]?.name ?? base}</a></td></tr>
              <tr><th scope="row">{freighter ? "Max payload" : "Seats"}</th><td>{freighter ? formatWeight(type.max_cargo, type.weight_unit) : formatNumber(type.max_pax)}</td></tr>
              <tr><th scope="row">Planning range</th><td>{info ? `${formatNumber(info.range_nm)} nm` : "—"}</td></tr>
              <tr><th scope="row">Planning cruise</th><td>{info ? `${info.cruise_kt} kt` : "—"}</td></tr>
              <tr><th scope="row">Airframes</th><td>{type.aircraft_count} · {type.registrations.join(", ") || "—"}</td></tr>
              <tr><th scope="row">Simulator model</th><td>{sim ?? "—"}</td></tr>
              <tr><th scope="row">Destinations</th><td>{destinations.size} airports</td></tr>
              <tr><th scope="row">Longest route</th><td>{longest ? <a href={routeHref(longest)}>{routeKey(longest)} {longest.from}–{longest.to}, {formatNumber(longest.distance_nm)} nm</a> : "—"}</td></tr>
            </tbody>
          </table>
          <p className="fineprint">Range and cruise are rounded Crossroads planning figures, not manufacturer data. Aircraft names identify the simulator models we fly.</p>
        </div>
      </section>
      <section className="page">
        <SectionHead eyebrow="Schedule" title={`Routes for the ${shortName(type.name)}`} action={{ href: `#/routes?type=${encodeURIComponent(code)}`, label: "Filter on the network map" }} />
        <RouteTable routes={routes} snapshot={snapshot} caption={`Routes for the ${shortName(type.name)}`} omitType={code} />
        <nav className="pager" aria-label="Other aircraft">
          <a href={typeHref(prev.code)}>← {prev.name}</a>
          <a href="#/fleet">All fleet</a>
          <a href={typeHref(next.code)}>{next.name} →</a>
        </nav>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ one route

/** Route facts stay described as planned until booking is actually available. */
export function routeDescription(route: Route, snapshot: Pick<Snapshot, "airports" | "airline">): string {
  const a = snapshot.airports[route.from];
  const b = snapshot.airports[route.to];
  const distance = route.distance_nm != null ? `, ${formatNumber(route.distance_nm)} nm` : "";
  const types = `${route.types.length} aircraft ${route.types.length === 1 ? "type" : "types"}`;
  return `${routeKey(route)}: ${a?.name ?? route.from} to ${b?.name ?? route.to}${distance}, about ${formatDuration(route.duration_min)} block. ${bookingAvailable(snapshot) ? "Bookable on vAMSYS in" : countsPublic(snapshot) ? "Scheduled for" : "Planned for"} ${types}.`;
}

export function RoutePage({ snapshot, route }: PageProps & { route: Route | undefined }) {
  const { crew } = useCrew();
  const key = route ? routeKey(route) : "";
  const a = route ? snapshot.airports[route.from] : undefined;
  const b = route ? snapshot.airports[route.to] : undefined;
  const desc = route ? routeDescription(route, snapshot) : "";
  useEffect(() => {
    if (route) setMeta(`${key} ${route.from}–${route.to} · ${SITE}`, desc);
  }, [route, key, desc]);
  if (!route) return <NotFoundPage snapshot={snapshot} what="that route" />;
  const divisions = snapshot.airline.divisions;
  const d = routeDivision(route, divisions);
  const names = typeNames(snapshot);
  const course = a && b ? initialCourse(a, b) : null;
  const reverse = snapshot.routes.find((r) => r.from === route.to && r.to === route.from);
  const onward = onwardLegs(snapshot.routes, route, reverse);
  const runwaysFor = (icao: string) => crew?.airports[icao]?.runways ?? [];
  const longestRunway = (icao: string) => runwaysFor(icao).reduce((m, r) => Math.max(m, r.length_ft ?? 0), 0);
  const cardRunways = briefingRunways(crew?.airports, [route.from, route.to]);
  return (
    <>
      <PageHeader eyebrow={`Route · ${d >= 0 ? divisions[d]!.name : "Schedule"}${route.kind === "cargo" ? " · cargo" : ""}`} title={`${key} · ${route.from} to ${route.to}`} lede={`${a?.name ?? route.from} to ${b?.name ?? route.to}. ${formatNumber(route.distance_nm)} nm great-circle, about ${formatDuration(route.duration_min)} block.`}>
        <div className="hero__actions">
          <a className="button" href={bookUrl(snapshot)} rel="noopener">{bookingAvailable(snapshot) ? "Book on vAMSYS" : "How to join"}</a>
          {route.callsign ? <a className="button button--ghost" href={`#/crew?route=${encodeURIComponent(route.callsign)}`}>Crew Tools briefing</a> : null}
          <button type="button" className="button button--ghost" onClick={() => download(`${key}-briefing-card.txt`, briefingCard(snapshot, route, cardRunways))}>Download briefing card</button>
        </div>
      </PageHeader>
      <section className="page page--split page--split-wide">
        <div className="split__aside">
          <ExploreMap routes={[route]} airports={snapshot.airports} bases={bases(snapshot)} divisions={divisions} selectedRoute={key} onAirportClick={(icao) => { window.location.hash = airportHref(icao); }} height={400} label={`Great-circle track for ${key}`} />
        </div>
        <div>
          <SectionHead eyebrow="Flight facts" title="The leg" />
          <table className="table table--compact spec-table">
            <caption className="visually-hidden">{`${key} flight facts`}</caption>
            <tbody>
              <tr><th scope="row">Callsign</th><td>{route.callsign ?? "—"} <span className="muted">(flight {route.flight_number ?? "—"})</span></td></tr>
              <tr><th scope="row">Departure</th><td><a href={airportHref(route.from)}>{route.from} · {a?.name}</a>{longestRunway(route.from) ? <span className="sub">Longest runway {formatNumber(Math.round(longestRunway(route.from)))} ft</span> : null}</td></tr>
              <tr><th scope="row">Arrival</th><td><a href={airportHref(route.to)}>{route.to} · {b?.name}</a>{longestRunway(route.to) ? <span className="sub">Longest runway {formatNumber(Math.round(longestRunway(route.to)))} ft</span> : null}</td></tr>
              <tr><th scope="row">Distance</th><td>{formatNumber(route.distance_nm)} nm{course != null ? ` · initial course ${String(course).padStart(3, "0")}° true` : ""}</td></tr>
              <tr><th scope="row">Block estimate</th><td>{formatDuration(route.duration_min)}</td></tr>
              <tr><th scope="row">Tags</th><td>{route.tags.length ? route.tags.map((t) => <span key={t} className="tag">{t.replace(/-/g, " ")}</span>) : "—"}</td></tr>
            </tbody>
          </table>
          <SectionHead eyebrow="Fleet" title={`${route.types.length} aircraft types for this route`} />
          <p className="fineprint">Every public type whose planning range covers this leg is listed. No additional role or base filter applies.</p>
          <ul className="route-types">
            {route.types.map((t) => {
              const info = FLEET_INFO[t];
              const margin = info && route.distance_nm ? Math.round((route.distance_nm / info.range_nm) * 100) : null;
              return (
                <li key={t}>
                  <a href={typeHref(t)}><strong>{shortName(names[t] ?? t)}</strong> <span className="muted">{t}</span></a>
                  <span className="sub">{margin != null ? `Uses ${margin}% of planning range` : ""}</span>
                  <a className="text-link" href={simbriefUrl(route, t)} rel="noopener" target="_blank">Plan in SimBrief<span className="visually-hidden">{` for the ${shortName(names[t] ?? t)} (opens in a new tab)`}</span></a>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
      <section className="page">
        <SectionHead eyebrow="Keep going" title="Onward from here" />
        {reverse || onward.length ? (
          <ul className="onward">
            {reverse ? <li><a href={routeHref(reverse)}><strong>{routeKey(reverse)}</strong> return leg {reverse.from} → {reverse.to}</a></li> : null}
            {onward.map(({ route: r, shared }) => {
              // Only legs the arriving aircraft can fly, each with the types it shares with the route just flown.
              const name = snapshot.airports[r.to]?.name;
              return <li key={routeKey(r)}><a href={routeHref(r)}><strong>{routeKey(r)}</strong> {r.from} → {r.to}{name ? ` ${name}` : ""} · {formatNumber(r.distance_nm)} nm · {shared.join(", ")}</a></li>;
            })}
          </ul>
        ) : null}
        {/* With few such legs, the airport page lists every departure, whatever the aircraft. */}
        {onward.length < 3 ? <p><a className="text-link" href={airportHref(route.to)}>{`All departures from ${route.to}`} →</a></p> : null}
        <p className="fineprint">Distances are great-circle; block times are schedule estimates. Your SimBrief OFP has the real figures for the day's winds. Simulation use only.</p>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ plan a charter

const STATUS_LABEL: Record<FitStatus, string> = { fits: "Good fit", tight: "Tight", "short-range": "Out of range", "too-small": "Too small", "wrong-role": "Wrong role" };

export function PlanPage({ snapshot }: PageProps) {
  const airports = useMemo(() => servedAirports(snapshot).sort((x, y) => x.icao.localeCompare(y.icao)), [snapshot]);
  const [from, setFrom] = useState("KIND");
  const [to, setTo] = useState("KLAS");
  const [cargo, setCargo] = useState(false);
  const [load, setLoad] = useState(12);
  useEffect(() => setMeta(`Plan a charter · ${SITE}`, "A flight-simulation planning tool: pick two airports and a load and see which Crossroads aircraft suit the trip and which scheduled routes to book."), []);
  const { distance, suggestions } = useMemo(() => suggestFleet(snapshot, { from, to, load, cargo }), [snapshot, from, to, load, cargo]);
  const relevant = suggestions.filter((s) => s.status !== "wrong-role");
  // The types that can fly the trip are listed; the rest fold away under them.
  const fits = (s: FleetSuggestion) => s.status === "fits" || s.status === "tight";
  const fitting = relevant.filter(fits);
  const misfits = relevant.filter((s) => !fits(s));
  const anyScheduled = relevant.some((s) => s.scheduled.length);
  const pair = snapshot.routes.filter((r) => (r.from === from && r.to === to) || (r.from === to && r.to === from));
  const same = from === to;
  const block = (kt: number) => (distance ? formatDuration(Math.round((distance / kt) * 60 + 25)) : "—");
  const suggestion = (s: FleetSuggestion) => (
    <li key={s.type.code} className={`suggestion suggestion--${s.status}`}>
      <div className="suggestion__head">
        <a href={typeHref(s.type.code)}><strong>{shortName(s.type.name)}</strong> <span className="muted">{s.type.code}</span></a>
        <span className={`fit fit--${s.status}`}>{STATUS_LABEL[s.status]}</span>
      </div>
      <p className="sub">{s.reason}. {cargo ? formatWeight(s.capacity, s.type.weight_unit) : `${s.capacity ?? "—"} seats`} · base {baseFor(s.type.code)}{FLEET_INFO[s.type.code] && fits(s) ? ` · about ${block(FLEET_INFO[s.type.code]!.cruise_kt)} block` : ""}</p>
      {s.scheduled.length ? <p className="suggestion__routes">Scheduled: {s.scheduled.map((r) => <a key={routeKey(r)} href={routeHref(r)}>{routeKey(r)}</a>)}</p> : null}
    </li>
  );
  return (
    <>
      <PageHeader eyebrow="Simulation planning tool" title="Plan a charter" lede={`Pick two airports and your load. We'll match it against the Crossroads fleet by planning range and capacity and point you at matching routes on the ${countsPublic(snapshot) ? "published" : "planned"} schedule. This is a flight-sim planning aid: Crossroads is a virtual airline and doesn't sell real flights.`} />
      <section className="page">
        <form className="filters filters--top planner" onSubmit={(e) => e.preventDefault()}>
          <label>
            <span>From</span>
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              {airports.map((a) => <option key={a.icao} value={a.icao}>{a.icao} · {a.airport?.name}</option>)}
            </select>
          </label>
          <button type="button" className="button button--small button--quiet planner__swap" onClick={() => { setFrom(to); setTo(from); }} aria-label="Swap departure and arrival">⇄</button>
          <label>
            <span>To</span>
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              {airports.map((a) => <option key={a.icao} value={a.icao}>{a.icao} · {a.airport?.name}</option>)}
            </select>
          </label>
          <fieldset className="planner__mode">
            <legend>Load</legend>
            <div className="planner__options">
              <label><input type="radio" name="mode" checked={!cargo} onChange={() => { setCargo(false); setLoad(12); }} /> Passengers</label>
              <label><input type="radio" name="mode" checked={cargo} onChange={() => { setCargo(true); setLoad(30000); }} /> Cargo (kg)</label>
            </div>
          </fieldset>
          <label>
            <span>{cargo ? "Cargo, kg" : "Passengers"}</span>
            <input type="number" min={cargo ? 100 : 1} max={cargo ? 200000 : 400} step={cargo ? 500 : 1} value={load} onChange={(e) => setLoad(Math.max(0, Number(e.target.value) || 0))} />
          </label>
        </form>
        {/* Always in the page, so the message is announced when it appears. */}
        <div role="status">{same ? <p className="callout">Pick two different airports.</p> : null}</div>
        {same ? null : (
          <>
            <dl className="route-summary" aria-live="polite">
              <div><dt>Great-circle</dt><dd>{distance != null ? `${formatNumber(distance)} nm` : "—"}</dd></div>
              <div><dt>Suitable types</dt><dd>{fitting.length}</dd></div>
              <div><dt>Scheduled routes</dt><dd>{pair.length}</dd></div>
            </dl>
            <div className="page--split page--split-wide planner__grid">
              <div className="split__aside">
                <ExploreMap routes={pair} airports={snapshot.airports} bases={bases(snapshot)} divisions={snapshot.airline.divisions} extraLeg={[from, to]} height={360} label={`Great circle from ${from} to ${to}`} />
                {pair.length ? (
                  <div className="planner__routes">
                    <h2 className="h3">Book these scheduled routes</h2>
                    <ul className="onward">
                      {pair.map((r) => <li key={routeKey(r)}><a href={routeHref(r)}><strong>{routeKey(r)}</strong> {r.from} → {r.to} · {formatDuration(r.duration_min)} · {r.types.join(", ")}</a></li>)}
                    </ul>
                  </div>
                ) : (
                  <p className="callout">There's no scheduled Crossroads route between {from} and {to} yet, so it can't be booked on vAMSYS. The routes from <a href={airportHref(from)}>{from}</a> and <a href={airportHref(to)}>{to}</a> may get you there in legs.</p>
                )}
              </div>
              <div>
                <h2 className="h3">Fleet match</h2>
                {fitting.length ? <ol className="suggestions">{fitting.map(suggestion)}</ol> : null}
                {misfits.length ? (
                  <details className="suggestions-more">
                    <summary>{`${misfits.length} ${misfits.length === 1 ? "type that does" : "types that do"} not fit`}</summary>
                    <ol className="suggestions">{misfits.map(suggestion)}</ol>
                  </details>
                ) : null}
                {!anyScheduled && pair.length ? <p className="fineprint">The scheduled routes above are flown by other types than the best match.</p> : null}
              </div>
            </div>
            <p className="fineprint">Matches use rounded Crossroads planning ranges and the seat or payload figures in vAMSYS. Block estimates are still-air (cruise speed plus 25 minutes). Route options use planning range only: every public type that covers the leg is eligible, with no additional base, runway or role filter. Always dispatch with SimBrief.</p>
          </>
        )}
      </section>
    </>
  );
}

// ------------------------------------------------------------------ pilot resources

/** The tool links. The vAMSYS sign-in page is listed only once the airline's login link is set. */
function resourceLinks(snapshot: Snapshot): { title: string; href: string; body: string }[] {
  const login = snapshot.airline.pilot_login_url;
  return [
    ...(login ? [{ title: "vAMSYS pilot hub", href: login, body: "The Crossroads sign-in page on vAMSYS, for pilots who have joined: book routes, download Pegasus and see your logbook and rank. New pilots start on the Fly with us page." }] : []),
    { title: "SimBrief", href: "https://www.simbrief.com/", body: "Free flight planning. Link your Navigraph account, which is your SimBrief login, in vAMSYS to dispatch from a booking. Every route page here has a pre-filled SimBrief link." },
    { title: "Pegasus ACARS", href: PEGASUS_URL, body: `vAMSYS's flight tracker. ${pegasusDownload(hasFeature(snapshot, "acars_page"))} The official guide covers simulator setup, signing in, tracking your booking and filing the PIREP.` },
  ];
}

const GENERIC_CHECKLIST = `CROSSROADS EXECUTIVE & CHARTER - GENERIC FLOW CARD
Fictional virtual airline. For flight simulation only. Always use the checklist for your aircraft model.
------------------------------------------------------------
PRE-FLIGHT
[ ] Route booked in vAMSYS, SimBrief OFP generated
[ ] Weather and runway winds checked (Crew Tools)
[ ] Fuel = taxi + trip + contingency + alternate + 45 min reserve
[ ] Weights entered in the FMS from the OFP
[ ] Pegasus running and tracking BEFORE engine start

BEFORE TAKEOFF
[ ] Flight controls free and correct
[ ] Flaps / trim set for takeoff
[ ] V-speeds and FMS route checked
[ ] Transponder and lights on

CLIMB / CRUISE
[ ] 250 kt below 10,000 ft (US) unless ATC says otherwise
[ ] Cruise at the OFP level and cost index (see handbook)
[ ] Fuel checks against the OFP

DESCENT / APPROACH
[ ] Arrival and approach briefed, minimums set
[ ] Stabilised by 1,000 ft in cloud / 500 ft visual, or GO AROUND

AFTER LANDING
[ ] Smooth touchdown: up to 250 fpm
[ ] Taxi to a parking spot, park brake set
[ ] Engines off, then let Pegasus file the PIREP
[ ] PIREP comment optional: note anything unusual
`;

/** The handbook in brief on Resources. The section heading counts this list. */
const SOP_BRIEF: ReactNode[] = [
  <><strong>Right base, right aircraft.</strong> Light and mid-size jets at KTYQ, everything larger at KIND. The Piper M500 turboprop flies the shorter executive routes. Each route lists every public aircraft type whose planning range covers the leg.</>,
  <><strong>Gate to gate with <a href={PEGASUS_URL} rel="noopener">Pegasus</a>.</strong> No slew, time acceleration or in-flight refuelling.</>,
  <><strong>45 minutes final reserve</strong> on every flight. Dispatch with SimBrief.</>,
  <><strong>Stabilised or go around:</strong> 1,000 ft in cloud, 500 ft visual.</>,
  <><strong>250 kt below 10,000 ft</strong> in the US unless ATC says otherwise.</>,
  <><strong>Write it up.</strong> Diversions, go-arounds and firm landings go in the PIREP comments.</>,
];

/** What the schedule CSV holds, for the Resources card: the routes with no end date, and any dated specials apart. */
function csvCount(snapshot: Pick<Snapshot, "routes">): string {
  const undated = undatedRoutes(snapshot.routes).length;
  const dated = snapshot.routes.length - undated;
  return `All ${undated} routes${dated ? ` and ${dated} dated ${dated === 1 ? "special" : "specials"}` : ""}`;
}

export function ResourcesPage({ snapshot }: PageProps) {
  const { crew } = useCrew();
  const [pick, setPick] = useState(() => snapshot.routes[0] ? routeKey(snapshot.routes[0]) : "");
  useEffect(() => setMeta(`Pilot resources · ${SITE}`, "Downloads for Crossroads pilots: route briefing cards, a generic flow card, the full schedule as CSV and links to vAMSYS, Pegasus and SimBrief."), []);
  const route = snapshot.routes.find((r) => routeKey(r) === pick);
  const sorted = useMemo(() => [...snapshot.routes].sort((a, b) => routeKey(a).localeCompare(routeKey(b), "en", { numeric: true })), [snapshot.routes]);
  const cardRunways = route ? briefingRunways(crew?.airports, [route.from, route.to]) : undefined;
  return (
    <>
      <PageHeader eyebrow="Pilot resources" title="Everything for the flight deck" lede="Briefing cards built from the schedule, a generic flow card, the schedule as a spreadsheet and the tools we fly with. All of it is for flight simulation only." />
      <section className="page">
        <ul className="resource-grid">
          <li className="resource">
            <p className="eyebrow">Download</p>
            <h2 className="h3">Route briefing card</h2>
            <p>Flight, distance, initial course, block estimate, runways at both ends and the Crossroads checklist, as a printable text file.</p>
            <label className="resource__pick">
              <span>Route</span>
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                {sorted.map((r) => <option key={routeKey(r)} value={routeKey(r)}>{routeKey(r)} · {r.from} → {r.to}</option>)}
              </select>
            </label>
            <button type="button" className="button button--small" disabled={!route} onClick={() => route && download(`${routeKey(route)}-briefing-card.txt`, briefingCard(snapshot, route, cardRunways))}>Download card</button>
          </li>
          <li className="resource">
            <p className="eyebrow">Download</p>
            <h2 className="h3">Generic flow card</h2>
            <p>The Crossroads flow from booking to PIREP on one page. Use it alongside the checklist for your aircraft, never instead of it.</p>
            <button type="button" className="button button--small" onClick={() => download("crossroads-flow-card.txt", GENERIC_CHECKLIST)}>Download flow card</button>
          </li>
          <li className="resource">
            <p className="eyebrow">Download</p>
            <h2 className="h3">Full schedule (CSV)</h2>
            <p>{countsPublic(snapshot) ? csvCount(snapshot) : "Every route"} with distance, block estimate, division and eligible aircraft, ready for a spreadsheet.</p>
            <button type="button" className="button button--small" onClick={() => download("crossroads-schedule.csv", scheduleCsv(snapshot), "text/csv")}>Download CSV</button>
          </li>
        </ul>
      </section>
      <section className="page">
        <SectionHead eyebrow="Tools" title="What we fly with" />
        <ul className="resource-grid">
          {resourceLinks(snapshot).map((l) => (
            <li key={l.title} className="resource">
              <h3 className="h3"><a href={l.href} rel="noopener" target="_blank">{l.title}<span className="visually-hidden"> (opens in a new tab)</span> ↗</a></h3>
              <p>{l.body}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="page">
        <SectionHead eyebrow="SOPs in brief" title={`The ${numberWord(SOP_BRIEF.length)} rules`} action={{ href: "#/handbook", label: "Full handbook" }} />
        <ol className="sop-brief">
          {SOP_BRIEF.map((rule, i) => <li key={i}>{rule}</li>)}
        </ol>
        <p className="callout">New here? Start with <a href="#/pilots">how to join and fly</a>, then the <a href="#/careers">career ladder</a>.{registrationOpen(snapshot) ? <> <JoinButton snapshot={snapshot} quiet /></> : null}</p>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ network stats

function BarList({ bars, label, showValues, colorFor }: { bars: Bar[]; label: string; showValues: boolean; colorFor?: (bar: Bar) => string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <table className="bars" aria-label={label}>
      <tbody>
        {bars.map((bar) => (
          <tr key={bar.label} title={showValues ? `${bar.label}: ${bar.value}` : undefined}>
            <th scope="row">{bar.href ? <a href={bar.href}>{bar.label}</a> : bar.label}</th>
            <td className="bars__cell">
              <span className="bars__bar" style={{ width: `${(bar.value / max) * 100}%`, background: colorFor?.(bar) }} />
            </td>
            {showValues ? <td className="num bars__value">{bar.value}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The Stats page's search and link-preview description. While the schedule is planned (countsPublic
 * false) it states no count.
 */
export function statsDescription(snapshot: Pick<Snapshot, "routes" | "airports" | "fleet" | "hubs" | "airline">): string {
  return countsPublic(snapshot)
    ? `The Crossroads schedule in numbers: ${networkStats(snapshot).routes} routes, routes by division and aircraft, busiest destinations and the longest legs.`
    : "The planned Crossroads schedule: routes by division and aircraft, busiest destinations and the longest legs.";
}

export function StatsPage({ snapshot }: PageProps) {
  const stats = useMemo(() => networkStats(snapshot), [snapshot]);
  // Network totals (routes, average leg, international, countries, the whole schedule's length) only
  // once the schedule has read back from vAMSYS; the bars and the longest and shortest legs describe
  // the routes shown.
  const counted = countsPublic(snapshot);
  const description = statsDescription(snapshot);
  useEffect(() => setMeta(`Network stats · ${SITE}`, description), [description]);
  const live = snapshot.stats.all_time;
  return (
    <>
      <PageHeader eyebrow="Network stats" title="The schedule in numbers" lede={counted
        ? "Counted straight from the published schedule every time the site syncs. Flight activity figures appear here once live vAMSYS data is connected; nothing on this page is estimated."
        : "Drawn from the planned schedule for our new vAMSYS airline. Nothing on this page is estimated."}>
        {counted ? (
          <dl className="header-facts">
            <div><dt>Routes</dt><dd>{stats.routes}</dd></div>
            <div><dt>Average leg</dt><dd>{formatNumber(stats.averageNm)} nm</dd></div>
            <div><dt>International</dt><dd>{stats.international}</dd></div>
            <div><dt>Countries and territories</dt><dd>{stats.countries}</dd></div>
          </dl>
        ) : null}
      </PageHeader>
      <section className="page">
        <ul className="stat-tiles">
          {stats.longest ? <li><span className="stat-tiles__label">Longest route</span><a className="stat-tiles__value" href={routeHref(stats.longest)}>{formatNumber(stats.longest.distance_nm)} nm</a><span className="sub">{routeKey(stats.longest)} {stats.longest.from}–{stats.longest.to}</span></li> : null}
          {stats.shortest ? <li><span className="stat-tiles__label">Shortest route</span><a className="stat-tiles__value" href={routeHref(stats.shortest)}>{formatNumber(stats.shortest.distance_nm)} nm</a><span className="sub">{routeKey(stats.shortest)} {stats.shortest.from}–{stats.shortest.to}</span></li> : null}
          {counted ? <li><span className="stat-tiles__label">Whole schedule, end to end</span><span className="stat-tiles__value">{formatNumber(stats.totalScheduledNm)} nm</span><span className="sub">Every route flown once</span></li> : null}
          {live ? <li><span className="stat-tiles__label">Flights flown (vAMSYS)</span><span className="stat-tiles__value">{formatNumber(live.flights)}</span><span className="sub">All accepted PIREPs</span></li> : null}
        </ul>
      </section>
      <section className="page stats-grid">
        <div className="stats-card">
          <h2 className="h3">Routes by division</h2>
          <BarList bars={stats.byDivision} label="Routes by division" showValues={counted} colorFor={(b) => divisionColor(b.index ?? 0)} />
        </div>
        <div className="stats-card">
          <h2 className="h3">Routes by distance</h2>
          <BarList bars={stats.distanceBands} label="Routes by distance band" showValues={counted} />
        </div>
        <div className="stats-card">
          <h2 className="h3">Busiest destinations</h2>
          <BarList bars={stats.topAirports} label="Destinations by number of routes" showValues={counted} />
        </div>
        <div className="stats-card">
          <h2 className="h3">Routes each aircraft can fly</h2>
          <BarList bars={stats.byType} label="Routes per aircraft type" showValues={counted} />
        </div>
      </section>
      <section className="page">
        <p className="fineprint">{`A route counts once per direction, and for every division whose aircraft can fly it, so the division bars add up to more than ${counted ? `${stats.routes} routes` : "the whole schedule"}. Dated specials are left out. International means at least one end outside the 50 states.`}</p>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ 404

export function NotFoundPage({ snapshot, what }: PageProps & { what?: string }) {
  useEffect(() => setMeta(`Page not found · ${SITE}`, "That page isn't on the Crossroads site."), []);
  return (
    <section className="page page--narrow notfound">
      <p className="eyebrow">Error 404 · off the chart</p>
      <h1 className="page-title">We can't find {what ?? "that page"}</h1>
      <p className="lede">It may have moved, or the link has a typo. Try searching, or head to one of these:</p>
      <p className="hero__actions">
        <a className="button" href="#/">Home</a>
        <a className="button button--quiet" href="#/routes">Route network</a>
        <a className="button button--quiet" href="#/destinations">Destinations</a>
        <a className="button button--quiet" href="#/fleet">Fleet</a>
      </p>
      {/* Network counts only once the schedule has read back from vAMSYS; routes with no end date, as every count. */}
      {countsPublic(snapshot) ? <p className="fineprint">{`${undatedRoutes(snapshot.routes).length} routes and ${snapshot.fleet.length} aircraft types are on the schedule.`}</p> : null}
      <p className="hero__actions">
        {/* An event, not a prop: the airport, type and route pages render this page for unknown ids too. */}
        <button type="button" className="button button--quiet" onClick={() => window.dispatchEvent(new Event(SEARCH_EVENT))}>Search the site</button>
      </p>
    </section>
  );
}

// ------------------------------------------------------------------ site search dialog

export function SearchDialog({ snapshot, open, onClose }: { snapshot: Snapshot; open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  // No result is active until an arrow key picks one; Enter then opens the first result.
  const [active, setActive] = useState(-1);
  const index = useMemo(() => buildSearchIndex(snapshot), [snapshot]);
  const results: SearchEntry[] = useMemo(() => search(index, query, 12), [index, query]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      setQuery("");
      setActive(-1);
      window.setTimeout(() => input.current?.focus(), 0);
    } else if (!open && el.open) el.close();
  }, [open]);

  // Keep the highlighted result in view when the arrow keys move past the rows on screen.
  useEffect(() => {
    if (active >= 0) document.getElementById(`sr-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, results]);

  const go = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    onClose();
    window.location.hash = entry.href;
  };

  return (
    <dialog ref={dialog} className="search-dialog" aria-label="Search the site" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="search-dialog__box">
        <div className="search-dialog__bar">
          <label htmlFor="site-search" className="visually-hidden">Search routes, airports and aircraft</label>
          <input
            id="site-search"
            ref={input}
            type="search"
            value={query}
            placeholder="Search routes, airports, aircraft… (e.g. KASE, G650, CRX511)"
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={results.length > 0}
            aria-controls="site-search-results"
            aria-activedescendant={active >= 0 && results[active] ? `sr-${active}` : undefined}
            onChange={(e) => { setQuery(e.target.value); setActive(-1); }}
            onKeyDown={(e) => {
              const key = e.key;
              if (key === "ArrowDown" || key === "ArrowUp") { e.preventDefault(); setActive((i) => moveSearchActive(i, results.length, key)); }
              else if (key === "Enter") { e.preventDefault(); go(results[active] ?? results[0]); }
            }}
          />
          <button type="button" className="button button--small button--quiet" onClick={onClose}>Close</button>
        </div>
        <p className="search-dialog__status" role="status">{searchStatus(query, results.length)}</p>
        <ul id="site-search-results" role="listbox" className="search-results" aria-label="Results">
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.href}`} id={`sr-${i}`} role="option" aria-selected={i === active} className={i === active ? "is-active" : undefined} onMouseEnter={() => setActive(i)} onClick={() => go(r)}>
              <span className={`search-kind search-kind--${r.kind.toLowerCase()}`}>{r.kind}</span>
              <span className="search-results__text"><strong>{r.title}</strong><span className="sub">{r.subtitle}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

export function distanceBetween(snapshot: Snapshot, a: string, b: string): number | null {
  const x = snapshot.airports[a];
  const y = snapshot.airports[b];
  return x && y ? distanceNm(x, y) : null;
}
