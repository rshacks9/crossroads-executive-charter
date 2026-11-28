// Server-render every new page against the committed snapshot: catches render-time crashes and
// checks the key content without a browser. Leaflet needs a DOM, so the map module is stubbed.
import { readdirSync, readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApproachCard, Crew, CrewAirport, CrewRunway, GroupFlight, LiveFlight, RecentFlight, Snapshot } from "./data";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { AirportPage, DestinationsPage, ExplorerPanel, NotFoundPage, PlanPage, ResourcesPage, RoutePage, RouteRows, destinationsDescription, routeDescription, RunwayTable, SearchDialog, StatsPage, TypePage, runwayNote, sharedCrew, statsDescription } = await import("./explore-pages");
const { AUTOMATION_DISCLOSURE, AUTOMATION_LABEL, DISCORD_LABEL, DivisionDot, FIRST_PILOTS, FirstFlightCard, FleetPage, fleetGroupId, HOW_TO_JOIN, JOIN_TERMS, Leg, LivePage, MapLegend, NO_FLIGHTS_YET, NewsCard, PageHeader, REGISTER_LABEL, RoutesPage, HomePage, PilotsPage, bases, heroPitch, joinHref, joinLede, joinSteps, joinTitle, liveMapRoutes, newAirlineNote, openedPhrase, rangeLine, registrationOpen, shortName } = await import("./pages");
const { AboutPage, HandbookPage, CareersPage, NewsPage, ServicesPage, groupFlightNote } = await import("./info");
const { divisionColor, flightTitle, flightTooltip } = await import("./LiveMap");
const { MORE_COUNTRIES, airportSummary, defaultSimTypes, destinationBlurb, destinationGroups, findRoute, firstFlight, networkStats, onwardLegs, routeHref, routeKey, routesForTypes, servedAirports, suggestFleet } = await import("./explore");
const { firstWeekly, formatFeet, formatNumber, networkFacts, nextWeekly, payloadTonnes, routeDivision, utcDayMonth, weatherBoard, weeklyTime } = await import("./data");
const { AirportWeather, Approach, CREW_DESCRIPTION, CrewError, CrewPage, NoWeather, WeatherBoard, crewTitle } = await import("./crew");
const { DataError, Footer } = await import("./App");
const { FLEET_INFO, KTYQ_JETS, KTYQ_TYPES, NEWS, SERVICES, SOP_RULES, TOURS, VATSIM_REMARKS, baseFor, pegasusDownload, rulesUrl, withGlex } = await import("./content");
const { BOOKING_RULE, DISCLOSURE, FREE } = await import("./strings");
const { PRIVACY_PARAGRAPHS, PrivacyPage } = await import("./privacy");
const { capital, numberWord } = await import("./html-facts");

const snapshot: Snapshot = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8"));
/** The committed snapshot once its schedule has been compared with the vAMSYS route export: counts are public then. */
const ENTERED: Snapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } };
/** The committed snapshot with feature switches turned on, as a later read-back would. */
const withFeatures = (s: Snapshot, on: Partial<Record<string, boolean>>): Snapshot => ({ ...s, airline: { ...s.airline, features: { ...s.airline.features, ...on } } });
/** A login link for the tests only: the new airline's link has not been read back, so the config keeps it null. */
const LOGIN_FIXTURE = "https://vamsys.io/login/example";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("pages render from the snapshot", () => {
  it("home, fleet and network explorer", () => {
    expect(text(renderToString(<HomePage snapshot={snapshot} />))).toContain("Longest leg");
    const fleet = renderToString(<FleetPage snapshot={snapshot} />);
    expect(fleet).toContain('href="#/fleet/C750"');
    const routes = text(renderToString(<RoutesPage snapshot={snapshot} />));
    // The planned schedule states no count; once it reads back, the title counts the routes with no end date.
    expect(routes).toContain("The planned Crossroads schedule");
    const enteredRoutes = text(renderToString(<RoutesPage snapshot={{ ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } }} />));
    const facts = networkFacts(snapshot);
    expect(enteredRoutes).toContain(`${facts.routes} routes across ${facts.countries} countries and territories`);
    expect(enteredRoutes).not.toMatch(/routes?[^.]{0,40}from (Indianapolis|KIND|KTYQ|two Indianapolis)/);
    expect(routes).toContain("Choose an airport");
  });

  it("every destination page", () => {
    const served = new Set(snapshot.routes.flatMap((r) => [r.from, r.to]));
    for (const icao of served) {
      const html = text(renderToString(<AirportPage snapshot={snapshot} icao={icao} />));
      expect(html).toContain(`Routes serving ${icao}`);
    }
    // The planned schedule states no count; once it reads back, the title counts the airports of the
    // routes with no end date.
    expect(text(renderToString(<DestinationsPage snapshot={snapshot} />))).toContain("Airports on the planned schedule");
    const undatedServed = new Set(snapshot.routes.filter((r) => !r.end).flatMap((r) => [r.from, r.to]));
    expect(text(renderToString(<DestinationsPage snapshot={ENTERED} />))).toContain(`${undatedServed.size} airports on the schedule`);
  });

  it("every fleet detail page", () => {
    for (const f of snapshot.fleet) {
      const html = text(renderToString(<TypePage snapshot={snapshot} code={f.code} />));
      expect(html).toContain(f.name);
      expect(html).toContain("Planning range");
    }
  });

  it("draws the M600's range ring at Westfield-Barnes, where it flies, and keeps the base as KTYQ", () => {
    const m600 = text(renderToString(<TypePage snapshot={snapshot} code="M600" />));
    expect(m600).toContain("1,100 nm from KBAF");
    expect(m600).toContain("planning range from KBAF");
    expect(m600).not.toContain("nm from KTYQ");
    expect(m600).toContain("Base KTYQ");
    const c750 = text(renderToString(<TypePage snapshot={snapshot} code="C750" />));
    expect(c750).toContain("2,900 nm from KTYQ");
    expect(c750).toContain("planning range from KTYQ");
  });

  it("every route page", () => {
    for (const r of snapshot.routes) {
      const html = renderToString(<RoutePage snapshot={snapshot} route={findRoute(snapshot, r.callsign!)} />);
      expect(html).toContain("How to join");
      expect(html).not.toContain("Book on vAMSYS");
      expect(html).toContain("simbrief.com");
    }
  });

  it("planner, resources, stats and 404", () => {
    const plan = text(renderToString(<PlanPage snapshot={snapshot} />));
    expect(plan).toContain("Simulation planning tool");
    expect(plan).toContain("doesn't sell real flights");
    expect(text(renderToString(<ResourcesPage snapshot={snapshot} />))).toContain("Full schedule (CSV)");
    expect(text(renderToString(<StatsPage snapshot={snapshot} />))).toContain("Routes by division");
    expect(text(renderToString(<NotFoundPage snapshot={snapshot} />))).toContain("We can't find that page");
    expect(text(renderToString(<AirportPage snapshot={snapshot} icao="ZZZZ" />))).toContain("We can't find airport ZZZZ");
    expect(text(renderToString(<TypePage snapshot={snapshot} code="B748" />))).toContain("We can't find aircraft type B748");
  });

  it("keeps planned stats bars relative until their schedule counts read back", () => {
    const planned = renderToString(<StatsPage snapshot={snapshot} />);
    expect(planned).toContain('class="bars__bar"');
    expect(planned).not.toContain('bars__value');
    expect(planned).not.toMatch(/<tr[^>]*title="/);
    const entered = renderToString(<StatsPage snapshot={ENTERED} />);
    expect(entered).toContain('bars__value');
    expect(entered).toMatch(/<tr[^>]*title="/);
  });

  it("links Pegasus to the official vAMSYS guide everywhere it is offered", () => {
    const url = "https://vamsys.co.uk/docs/pegasus/pegasus-acars";
    for (const html of [
      renderToString(<ResourcesPage snapshot={snapshot} />),
      renderToString(<PilotsPage snapshot={snapshot} />),
      renderToString(<HandbookPage snapshot={snapshot} />),
      renderToString(<CareersPage snapshot={snapshot} />),
    ]) expect(html).toContain(`href="${url}"`);
    expect(renderToString(<ResourcesPage snapshot={snapshot} />)).not.toContain('href="https://vamsys.io/"');
  });

  it("sends pilots to the vAMSYS guide for the Pegasus download until the airline's Phoenix ACARS page exists", () => {
    // Phoenix lists Resources → Pegasus ACARS only once the new airline's ACARS page is restored (features.acars_page).
    expect(snapshot.airline.features?.acars_page).toBe(false);
    const download = pegasusDownload(false);
    expect(download).toBe("Download Pegasus ACARS from the vAMSYS Pegasus guide and sign in with your vAMSYS email and password.");
    const phoenix = "In Phoenix, open Resources → Pegasus ACARS to download it";
    const stale = /guide[^.]*says where to (download|get)|guide covers downloading/i;
    const pages = [HomePage, FleetPage, RoutesPage, DestinationsPage, ServicesPage, PlanPage, LivePage, CareersPage, HandbookPage, ResourcesPage, StatsPage, CrewPage, NewsPage, AboutPage, PilotsPage, NotFoundPage].map((Page) => text(renderToString(<Page snapshot={snapshot} />)));
    for (const page of pages) {
      expect(page).not.toMatch(stale);
      expect(page).not.toContain(phoenix);
    }
    // The source too, so copy that only some snapshots render can't bring the old wording back.
    const dir = new URL("./", import.meta.url);
    const sources = readdirSync(dir).filter((f) => /[.]tsx?$/.test(f) && !/[.]test[.]/.test(f));
    expect(sources).toContain("pages.tsx");
    expect(sources).toContain("explore-pages.tsx");
    for (const f of sources) expect(readFileSync(new URL(f, dir), "utf-8"), f).not.toMatch(stale);
    // The join page: the Install Pegasus ACARS step names the download, then FSUIPC, the booking tip and the guide link.
    const pilots = text(renderToString(<PilotsPage snapshot={snapshot} />));
    const start = pilots.indexOf("Install Pegasus ACARS");
    expect(start).toBeGreaterThan(-1);
    const step = pilots.slice(start, pilots.indexOf("Pick your first flight", start));
    expect(step).toContain(download);
    expect(step).toContain("On MSFS it needs FSUIPC and its WASM module.");
    expect(step).toContain("Pegasus lists Crossroads only once you hold a booking");
    const help = "For setup help, see the vAMSYS Pegasus ACARS guide linked below";
    expect(step).toContain(help);
    expect(step.indexOf("Pegasus ACARS guide (vAMSYS docs)")).toBeGreaterThan(step.indexOf(help));
    // The Resources page: the Pegasus ACARS card says the same and still links the guide.
    const resourcesHtml = renderToString(<ResourcesPage snapshot={snapshot} />);
    expect(resourcesHtml).toContain('href="https://vamsys.co.uk/docs/pegasus/pegasus-acars" rel="noopener" target="_blank">Pegasus ACARS<');
    expect(text(resourcesHtml)).toContain(`vAMSYS's flight tracker. ${download} The official guide covers simulator setup, signing in, tracking your booking and filing the PIREP.`);
    // Once the ACARS page reads back, both name the Phoenix path.
    const restored = withFeatures(snapshot, { acars_page: true });
    expect(text(renderToString(<PilotsPage snapshot={restored} />))).toContain(phoenix);
    expect(text(renderToString(<ResourcesPage snapshot={restored} />))).toContain(phoenix);
  });

  it("names the VATSIM remark only once the new airline's NOTAM carries it, breaking it after the slash", () => {
    expect(VATSIM_REMARKS).toBe("CALLSIGN/CROSSROADS");
    const render = (s: Snapshot) => [HandbookPage, PilotsPage, ResourcesPage, CareersPage, NewsPage].map((Page) => renderToString(<Page snapshot={s} />));
    // features.remark_notam false: the remark appears nowhere, and pilots are told the callsign and the Code of Conduct.
    expect(snapshot.airline.features?.remark_notam).toBe(false);
    for (const html of render(snapshot)) expect(html.replace(/<wbr ?[/]?>/g, "")).not.toMatch(/[A-Z]+[/]CROSSROADS|RMK[/]|CROSSROADS VIRTUAL/);
    expect(text(renderToString(<PilotsPage snapshot={snapshot} />))).toContain("If you fly online, use your CRX callsign and follow the VATSIM Code of Conduct.");
    // On: one remark string wherever it is shown; the handbook value may break after the slash.
    const on = withFeatures(snapshot, { remark_notam: true });
    const pages = render(on);
    expect(pages[0]).toMatch(/CALLSIGN[/]<wbr ?[/]?>CROSSROADS/);
    for (const page of pages.map((html) => text(html.replace(/<wbr ?[/]?>/g, "")))) {
      for (const remark of page.match(/[A-Z]+[/]CROSSROADS[A-Z]*/g) ?? []) expect(remark).toBe(VATSIM_REMARKS);
    }
    expect(text(pages[1]!)).toContain(`put ${VATSIM_REMARKS} in your flight plan remarks`);
  });

  it("keys map legends to the lines drawn and explains shared division counts", () => {
    const total = snapshot.routes.length;
    const legend = text(renderToString(<MapLegend snapshot={snapshot} routes={snapshot.routes} />));
    expect(legend).toContain("Cargo routes dashed");
    // Until a route carries the executive-charter tag, no line is drawn in that division's colour.
    if (!snapshot.routes.some((r) => r.tags.includes("executive-charter"))) expect(legend).not.toContain("Executive Charter");
    const cargo = text(renderToString(<MapLegend snapshot={snapshot} routes={snapshot.routes.filter((r) => r.kind === "cargo")} />));
    expect(cargo).toContain("Cargo Charter");
    expect(cargo).not.toContain("Executive");
    expect(renderToString(<MapLegend snapshot={snapshot} routes={[]} />)).toBe("");
    for (const html of [
      renderToString(<DestinationsPage snapshot={snapshot} />),
      renderToString(<AirportPage snapshot={snapshot} icao="KIND" />),
      renderToString(<TypePage snapshot={snapshot} code="C25C" />),
    ]) expect(html).toContain('aria-label="Map legend"');
    const home = text(renderToString(<HomePage snapshot={snapshot} />));
    expect(home).toContain("Based KTYQ and KIND");
    // Division route counts only once the schedule has read back from vAMSYS.
    expect(home).not.toContain(`of ${total} routes`);
    expect(home).not.toContain("so the counts add up to more than");
    const enteredHome = text(renderToString(<HomePage snapshot={{ ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } }} />));
    const undatedTotal = snapshot.routes.filter((r) => !r.end).length;
    expect(enteredHome).toContain(`of ${undatedTotal} routes`);
    expect(enteredHome).toContain(`so the counts add up to more than ${undatedTotal}`);
    // The Stats page says the same, with the count once the schedule has read back.
    expect(text(renderToString(<StatsPage snapshot={snapshot} />))).toContain("add up to more than the whole schedule");
    expect(text(renderToString(<StatsPage snapshot={ENTERED} />))).toContain(`add up to more than ${undatedTotal} routes`);
  });

  it("explains the explorer's keys to keyboards and the two-finger move to touch screens", () => {
    const html = renderToString(<RoutesPage snapshot={snapshot} />);
    expect(text(html)).toContain("Escape to clear");
    expect(html).toContain('aria-label="Route explorer map" aria-describedby="explorer-keys"');
    expect(html).toContain('<p class="fineprint kbd-hint" id="explorer-keys">Keyboard: Tab to an airport on the map, arrow keys to move between airports,');
    expect(text(html)).toContain("Choose any airport on the map or in the list");
    expect(text(html)).not.toMatch(/click/i);
    for (const page of [html, renderToString(<DestinationsPage snapshot={snapshot} />), renderToString(<HomePage snapshot={snapshot} />), renderToString(<LivePage snapshot={snapshot} />)]) {
      expect(page).toContain('<p class="map-hint">Use two fingers to move the map.</p>');
    }
    const airport = text(renderToString(<AirportPage snapshot={snapshot} icao="KIND" />));
    expect(airport).toContain("Select a route line to highlight it, or another airport to open its page.");
    expect(airport).not.toMatch(/click/i);
  });

  it("announces only the explorer's route count, from a live region that is there before an airport is chosen", () => {
    const noop = () => undefined;
    const panel = renderToString(<ExplorerPanel snapshot={snapshot} routes={snapshot.routes} selected="KIND" onSelect={noop} selectedRoute={null} onRoute={noop} />);
    expect(panel).toContain('<aside class="explorer__panel" aria-label="Route explorer">');
    expect(panel).not.toContain("aria-live");
    expect(panel.match(/role="status"/g)).toHaveLength(1);
    const start = panel.indexOf('role="status">');
    expect(text(panel.slice(start, panel.indexOf("</p>", start)))).toMatch(/[0-9]+ routes in this view/);
    // With no airport the same element is in place, empty: a region added along with its text is often not read out.
    const emptyHtml = renderToString(<ExplorerPanel snapshot={snapshot} routes={snapshot.routes} selected={null} onSelect={noop} selectedRoute={null} onRoute={noop} />);
    expect(emptyHtml.match(/role="status"/g)).toHaveLength(1);
    expect(emptyHtml).toContain('<div class="explorer__airport"><p class="visually-hidden" role="status"></p><p class="explorer__hint">');
    const empty = text(emptyHtml);
    expect(empty).toContain("Choose an airport");
    expect(empty).toContain("Pick an airport here or on the map");
    expect(empty).not.toMatch(/click/i);
  });

  it("lists each runway strip once, with both ends' true headings", () => {
    const crew: Crew = JSON.parse(readFileSync(new URL("../public/data/crew.json", import.meta.url), "utf-8"));
    const html = renderToString(<RunwayTable icao="KIND" runways={crew.airports.KIND!.runways} />);
    const body = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
    expect(body.match(/<tr>/g)).toHaveLength(3);
    expect(html).toContain("<strong>05R/23L</strong>");
    expect(html).not.toContain("23L/05R");
    expect(html).toContain('<span class="sub">135°/315° true</span>');
  });

  it("names each SimBrief link by its aircraft, so a list of links reads as distinct", () => {
    const route = [...snapshot.routes].sort((a, b) => b.types.length - a.types.length)[0]!;
    expect(route.types.length).toBeGreaterThan(1);
    const html = renderToString(<RoutePage snapshot={snapshot} route={route} />);
    const names = [...html.matchAll(/Plan in SimBrief<span class="visually-hidden">([^<]*)<[/]span>/g)].map((m) => m[1]!);
    expect(names).toHaveLength(route.types.length);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^ for the .+ [(]opens in a new tab[)]$/);
  });

  it("offers onward legs that share an aircraft type, with the airport name and the shared types", () => {
    const route = findRoute(snapshot, "CRX524")!;
    const back = snapshot.routes.find((r) => r.from === route.to && r.to === route.from);
    const legs = onwardLegs(snapshot.routes, route, back);
    const html = renderToString(<RoutePage snapshot={snapshot} route={route} />);
    const start = html.indexOf('<ul class="onward">');
    const list = html.slice(start, html.indexOf("</ul>", start));
    expect(list.match(/<li>/g)).toHaveLength(legs.length + (back ? 1 : 0));
    for (const { route: leg, shared } of legs) {
      expect(shared.length).toBeGreaterThan(0);
      expect(list).toContain(`href="${routeHref(leg)}"`);
      expect(text(list)).toContain(`${leg.to} ${snapshot.airports[leg.to]!.name} · `);
      expect(text(list)).toContain(` nm · ${shared.join(", ")}`);
    }
  });

  it("links to every departure from the arrival airport when fewer than three legs share a type", () => {
    const backOf = (r: (typeof snapshot.routes)[number]) => snapshot.routes.find((b) => b.from === r.to && b.to === r.from);
    const few = snapshot.routes.find((r) => onwardLegs(snapshot.routes, r, backOf(r)).length < 3)!;
    const html = renderToString(<RoutePage snapshot={snapshot} route={few} />);
    expect(html).toMatch(new RegExp(`<a class="text-link" href="#/airport/${few.to}">All departures from ${few.to}`));
    const full = findRoute(snapshot, "CRX524")!;
    expect(onwardLegs(snapshot.routes, full, backOf(full)).length).toBeGreaterThanOrEqual(3);
    expect(text(renderToString(<RoutePage snapshot={snapshot} route={full} />))).not.toContain("All departures from");
  });

  it("planner: radios in one box, an announced same-airport message, types that do not fit folded away", () => {
    const html = renderToString(<PlanPage snapshot={snapshot} />);
    expect(html).toMatch(/<legend>Load<[/]legend><div class="planner__options"><label>/);
    expect(html).toContain('<div role="status"></div>');
    const { suggestions } = suggestFleet(snapshot, { from: "KIND", to: "KLAS", load: 12, cargo: false });
    const fitting = suggestions.filter((s) => s.status === "fits" || s.status === "tight");
    const misfits = suggestions.filter((s) => s.status === "short-range" || s.status === "too-small");
    expect(fitting.length).toBeGreaterThan(0);
    expect(misfits.length).toBeGreaterThan(0);
    const fold = html.indexOf('<details class="suggestions-more">');
    expect(fold).toBeGreaterThan(0);
    expect(text(html.slice(fold))).toContain(`${misfits.length} ${misfits.length === 1 ? "type that does" : "types that do"} not fit`);
    for (const s of fitting) {
      const at = html.indexOf(`href="#/fleet/${s.type.code}"`);
      expect(at, s.type.code).toBeGreaterThan(-1);
      expect(at, s.type.code).toBeLessThan(fold);
    }
    for (const s of misfits) expect(html.indexOf(`href="#/fleet/${s.type.code}"`), s.type.code).toBeGreaterThan(fold);
    expect(html.slice(0, fold)).not.toMatch(/suggestion--(short-range|too-small)/);
    expect(html).not.toContain("suggestion--wrong-role");
  });

  it("names every data table with a caption; the tables that stack on phones keep explicit table roles", () => {
    const c25c = snapshot.fleet.find((f) => f.code === "C25C")!;
    expect(renderToString(<TypePage snapshot={snapshot} code="C25C" />)).toContain(`<caption class="visually-hidden">${c25c.name} at a glance</caption>`);
    expect(renderToString(<RoutePage snapshot={snapshot} route={findRoute(snapshot, "CRX524")} />)).toContain('<caption class="visually-hidden">CRX524 flight facts</caption>');
    const crew: Crew = JSON.parse(readFileSync(new URL("../public/data/crew.json", import.meta.url), "utf-8"));
    expect(renderToString(<RunwayTable icao="KIND" runways={crew.airports.KIND!.runways} />)).toContain('<caption class="visually-hidden">Runways at KIND</caption>');
    const landed = { callsign: "CRX524", flight_number: "524", from: "CYYZ", to: "KIND", aircraft: "E175", landing_rate: -140, duration_min: 95, landed: snapshot.generated_at };
    const home = renderToString(<HomePage snapshot={{ ...snapshot, recent_flights: [landed] }} />);
    expect(home).toContain('<caption class="visually-hidden">Latest flights</caption>');
    const flight = { callsign: "CRX524", flight_number: "524", from: "CYYZ", to: "KIND", phase: "Cruise", aircraft: "E175", aircraft_name: null, registration: null, pilot: null, rank: null, network: null, lat: 42.5, lon: -82.1, altitude_ft: 35000, groundspeed_kt: 450, heading: 225, route_nm: 380, remaining_nm: 120, eta: null };
    const live = renderToString(<LivePage snapshot={{ ...snapshot, live: [flight] }} />);
    expect(live).toContain('<caption class="visually-hidden">Flights in progress</caption>');
    const handbook = renderToString(<HandbookPage snapshot={snapshot} />);
    expect(handbook).toContain('<caption class="visually-hidden">Flight-number blocks</caption>');
    expect(handbook).toContain('<caption class="visually-hidden">Cost index guidance</caption>');
    const roles: Record<string, string> = { thead: "rowgroup", tbody: "rowgroup", tr: "row", th: "columnheader", td: "cell" };
    for (const [html, count] of [[handbook, 2], [live, 1]] as const) {
      expect(html.match(/<table class="table" role="table">/g)).toHaveLength(count);
      for (const [, tag, attrs] of html.matchAll(/<(thead|tbody|tr|th|td)( [^>]*)?>/g)) expect(attrs ?? "", tag).toContain(`role="${roles[tag!]}"`);
    }
    // The home page's latest flights stack on phones too: four columns and the automation label are wider than a phone.
    const wrap = home.indexOf('<div class="table-wrap table-wrap--compact"');
    expect(wrap).toBeGreaterThan(-1);
    const latest = home.slice(wrap, home.indexOf("</table>", wrap));
    expect(latest).toContain('tabindex="0" role="region" aria-label="Recent flights"');
    expect(latest).toContain('<table class="table table--compact" role="table"><caption class="visually-hidden">Latest flights</caption>');
    for (const [, tag, attrs] of latest.matchAll(/<(thead|tbody|tr|th|td)( [^>]*)?>/g)) expect(attrs ?? "", tag).toContain(`role="${roles[tag!]}"`);
    expect([...latest.matchAll(/<td data-label="([^"]+)"/g)].map((m) => m[1])).toEqual(["Flight", "Route", "Aircraft", "Landing"]);
    expect(latest.match(/<td[ >]/g)).toHaveLength(4);
  });

  it("pages route lists 25 at a time, in a named table with sortable columns", () => {
    const total = snapshot.routes.length;
    const html = renderToString(<RoutesPage snapshot={snapshot} />);
    const body = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
    expect(body.match(/<tr>/g)).toHaveLength(25);
    const page = text(html);
    // The planned schedule shows its routes, but neither the pager nor the headings say how many.
    expect(page).toContain("Showing the first 25");
    expect(page).toContain("Show 25 more");
    expect(page).toContain("Show all");
    expect(page).toContain("Routes shown");
    expect(page).toContain("Jump to the route list");
    for (const counted of [`of ${total}`, `Show all ${total}`, `${total} routes`]) expect(page).not.toContain(counted);
    expect(html).not.toContain("<dt>Routes shown</dt>");
    expect(html).not.toContain("<dt>Airports</dt>");
    expect(html).toContain("<dt>Longest</dt>");
    // Once it reads back, they count the routes.
    const entered = text(renderToString(<RoutesPage snapshot={ENTERED} />));
    expect(entered).toContain(`Showing 25 of ${total}`);
    expect(entered).toContain(`Show all ${total}`);
    expect(entered).toContain(`${total} routes shown`);
    expect(entered).toContain(`Jump to the ${total} routes`);
    expect(page).toMatch(/Details for CRX\d+/);
    expect(html).toContain('<caption class="visually-hidden">Routes shown</caption>');
    expect(html.match(/class="th-sort"/g)).toHaveLength(5);
    expect(html).not.toContain("aria-sort");
    expect(renderToString(<AirportPage snapshot={snapshot} icao="KIND" />)).toContain('<caption class="visually-hidden">Routes serving KIND</caption>');
    expect(text(renderToString(<TypePage snapshot={snapshot} code="C25C" />))).toContain("Other aircraft");
  });

  it("lists routes on phones as one two-line link per route", () => {
    const divisions = snapshot.airline.divisions;
    const routes = snapshot.routes.filter((r) => routeDivision(r, divisions) >= 0).slice(0, 4);
    const html = renderToString(<RouteRows routes={routes} snapshot={snapshot} />);
    expect(html.match(/<a /g)).toHaveLength(routes.length);
    for (const r of routes) expect(html).toContain(`href="${routeHref(r)}"`);
    expect(text(html)).toContain(divisions[routeDivision(routes[0]!, divisions)]!.name);
    expect(html).toContain('<span class="visually-hidden">to </span>');
    // The other airport's full name, in up to two lines and in the title for a pointer.
    const titles = [...html.matchAll(/<span class="route-row__name" title="([^"]*)">([^<]*)<[/]span>/g)];
    expect(titles).toHaveLength(routes.length);
    for (const [, title, name] of titles) {
      expect(title).toBe(name);
      expect(title!.length).toBeGreaterThan(4);
    }
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf-8");
    const rule = css.split("\n").find((line) => line.startsWith(".route-row__name {")) ?? "";
    expect(rule).toContain("-webkit-line-clamp: 2");
    expect(rule).not.toContain("white-space: nowrap");
  });

  it("search announces its count in one status line, and the 404 offers a search button", () => {
    const html = renderToString(<SearchDialog snapshot={snapshot} open={false} onClose={() => undefined} />);
    expect(html).toContain('<p class="search-dialog__status" role="status">Type an ICAO or IATA code');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).not.toContain("aria-activedescendant");
    expect(html).not.toContain("search-dialog__empty");
    const notFound = renderToString(<NotFoundPage snapshot={snapshot} />);
    expect(notFound).toMatch(/<button type="button" class="button button--quiet">Search the site<[/]button>/);
    expect(text(notFound)).not.toContain("Press /");
  });

  it("takes division colours from the theme, so dots, accents and bars follow the toggle", () => {
    expect([0, 1, 5, 6, 7, -1].map(divisionColor)).toEqual(["var(--div-0)", "var(--div-1)", "var(--div-5)", "var(--div-0)", "var(--div-1)", "var(--div-5)"]);
    expect(renderToString(<DivisionDot index={2} />)).toContain('style="background:var(--div-2)"');
    expect(renderToString(<HomePage snapshot={snapshot} />)).toContain("--accent:var(--div-0)");
    for (const html of [
      renderToString(<FleetPage snapshot={snapshot} />),
      renderToString(<ServicesPage snapshot={snapshot} />),
    ]) expect(html).toContain("--accent:var(--div-");
    // The type-page accent belongs to its livery figure, which is deliberately absent
    // until the new paint scheme is verified. A type photo is not a livery preview.
    expect(renderToString(<TypePage snapshot={snapshot} code="C510" />)).not.toContain('class="type-livery"');
    expect(renderToString(<StatsPage snapshot={snapshot} />)).toMatch(/background:var[(]--div-[0-5][)]/);
  });

  it("while join_url is unset, join buttons say How to join and lead to Fly with us, which says registration isn't open", () => {
    const config = JSON.parse(readFileSync(new URL("../../site.config.json", import.meta.url), "utf-8"));
    expect(snapshot.airline.join_url).toBe(config.join_url);
    expect(snapshot.airline.join_url).toBeNull();
    // The new airline's login link (and so its rules link) is unset until it reads back.
    expect(snapshot.airline.pilot_login_url).toBe(config.pilot_login_url);
    expect(snapshot.airline.pilot_login_url).toBeNull();
    expect(rulesUrl(snapshot.airline)).toBeNull();
    expect(registrationOpen(snapshot)).toBe(false);
    expect(joinHref(snapshot)).toEqual({ href: "#/pilots", external: false });
    for (const html of [renderToString(<HomePage snapshot={snapshot} />), renderToString(<CareersPage snapshot={snapshot} />)]) {
      expect(html).toContain(`<a class="button" href="#/pilots">${HOW_TO_JOIN}</a>`);
      expect(html).not.toContain(`>${REGISTER_LABEL}</a>`);
      expect(html).not.toContain("vamsys.io/register");
    }
    const pilots = renderToString(<PilotsPage snapshot={snapshot} />);
    expect(text(pilots)).toContain("Registration isn't open yet. Crossroads is brand new, and its sign-up page on vAMSYS isn't taking new pilots yet.");
    expect(text(pilots)).toContain("Not open yet: see the note at the top of this page.");
    expect(pilots).not.toContain("Existing pilots: log in");
    expect(pilots).not.toContain("vamsys.io/register");
    expect(pilots).not.toContain(`>${REGISTER_LABEL}</a>`);
    expect(renderToString(<ResourcesPage snapshot={snapshot} />)).not.toContain('class="button button--ghost"');
    // With a login link (once it reads back): the log-in button, the rules link and the pilot hub card.
    const login: Snapshot = { ...snapshot, airline: { ...snapshot.airline, pilot_login_url: LOGIN_FIXTURE } };
    expect(rulesUrl(login.airline)).toBe("https://vamsys.io/example/rules");
    const withLogin = renderToString(<PilotsPage snapshot={login} />);
    expect(withLogin).toContain(`href="${LOGIN_FIXTURE}" rel="noopener">Existing pilots: log in</a>`);
    expect(withLogin).toContain('href="https://vamsys.io/example/rules"');
    expect(text(renderToString(<ResourcesPage snapshot={login} />))).toContain("book routes, download Pegasus and see your logbook and rank.");
  });

  it("names no vAMSYS slug in the site code: the login link comes from site.config.json only", () => {
    const dir = new URL("./", import.meta.url);
    for (const f of readdirSync(dir).filter((name) => /[.]tsx?$/.test(name) && !/[.]test[.]/.test(name))) {
      expect(readFileSync(new URL(f, dir), "utf-8"), f).not.toMatch(/vamsys[.]io[/](login|register)[/][a-z]/);
      expect(readFileSync(new URL(f, dir), "utf-8"), f).not.toMatch(/vamsys[.]io[/]crossroads/);
    }
  });

  it("once join_url is set, every join button goes straight to the vAMSYS sign-up page", () => {
    const signup = "https://vamsys.io/register/example";
    const open: Snapshot = { ...snapshot, airline: { ...snapshot.airline, join_url: signup } };
    expect(registrationOpen(open)).toBe(true);
    expect(joinHref(open)).toEqual({ href: signup, external: true });
    for (const html of [renderToString(<PilotsPage snapshot={open} />), renderToString(<HomePage snapshot={open} />), renderToString(<ResourcesPage snapshot={open} />), renderToString(<CareersPage snapshot={open} />)]) {
      expect(html).toContain(`href="${signup}" rel="noopener">${REGISTER_LABEL}</a>`);
      expect(text(html)).not.toContain("isn't open yet");
    }
    expect(renderToString(<PilotsPage snapshot={open} />)).toContain(`<a class="text-link" href="${signup}" rel="noopener">Crossroads sign-up page on vAMSYS`);
    expect(renderToString(<HomePage snapshot={open} />)).toContain(`<a class="button button--ghost" href="#/pilots">${HOW_TO_JOIN}</a>`);
  });

  it("uses one label per action: no retired join or booking labels on any page, open or closed", () => {
    const open: Snapshot = { ...snapshot, airline: { ...snapshot.airline, join_url: "https://vamsys.io/register/example" } };
    for (const s of [snapshot, open]) {
      for (const html of [HomePage, PilotsPage, CareersPage, ResourcesPage].map((Page) => renderToString(<Page snapshot={s} />))) {
        expect(html).not.toMatch(/>(Applications open soon|Apply to fly with us|Apply on vAMSYS|Join Crossroads|Start as a Cadet|How it works|How a flight works|Book this flight in Phoenix)</);
      }
    }
  });

  it("keeps the page-header text in one block, with the facts or buttons after it", () => {
    expect(renderToString(<PageHeader eyebrow="Fleet" title="From Mustang to 777F" />)).toBe(
      '<header class="page-header"><div class="page-header__inner"><div class="page-header__text"><p class="eyebrow eyebrow--on-ink">Fleet</p><h1 class="page-title">From Mustang to 777F</h1></div></div></header>',
    );
    // The fleet and stats totals are header facts only once the schedule has read back from vAMSYS.
    for (const html of [renderToString(<FleetPage snapshot={ENTERED} />), renderToString(<StatsPage snapshot={ENTERED} />), renderToString(<AirportPage snapshot={snapshot} icao="KIND" />)]) {
      expect(html).toMatch(/<p class="page-header__lede">[^<]*<[/]p><[/]div><dl class="header-facts">/);
    }
    for (const html of [renderToString(<FleetPage snapshot={snapshot} />), renderToString(<StatsPage snapshot={snapshot} />)]) {
      expect(html).toMatch(/<p class="page-header__lede">[^<]*<[/]p><[/]div><[/]div><[/]header>/);
      expect(html).not.toContain('class="header-facts"');
    }
    expect(renderToString(<PilotsPage snapshot={snapshot} />)).toMatch(/<p class="page-header__lede">[^<]*<[/]p><[/]div><div class="hero__actions">/);
  });

  it("gives Crew Tools the same page header as every other page, hidden on the printed briefing", () => {
    const html = renderToString(<CrewPage snapshot={snapshot} />);
    expect(html).toMatch(/^<header class="page-header crew-header"><div class="page-header__inner"><div class="page-header__text"><p class="eyebrow eyebrow--on-ink">Simulation briefing tool<[/]p><h1 class="page-title">Crew Tools<[/]h1><p class="page-header__lede">Pick a flight and an aircraft/);
    expect(html).not.toContain("crew__intro");
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf-8");
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toMatch(/[.]crew-header[^{]*[{] display: none !important; [}]/);
  });

  it("titles Crew Tools with the chosen flight", () => {
    const route = snapshot.routes.find((r) => r.callsign === "CRX101")!;
    expect(crewTitle(route, "Crossroads Executive & Charter")).toBe(`CRX101 ${route.from}–${route.to} briefing · Crew Tools · Crossroads Executive & Charter`);
    expect(crewTitle(undefined, "Crossroads Executive & Charter")).toBe("Crew Tools · Crossroads Executive & Charter");
    expect(CREW_DESCRIPTION).toMatch(/^Route briefings with live METAR and TAF/);
  });

  it("fleet cards: figures with a small unit, payload in tonnes, the role as the only eyebrow word, a strip without art", () => {
    const html = renderToString(<FleetPage snapshot={snapshot} />);
    for (const f of snapshot.fleet) {
      const info = FLEET_INFO[f.code];
      if (info) {
        expect(html).toContain(`${formatNumber(info.range_nm)}<span class="specs__unit"> nm</span>`);
        expect(html).toContain(`${info.cruise_kt}<span class="specs__unit"> kt</span>`);
        expect(text(html)).toContain(`${f.code} · ${info.role}`);
      }
      if ((f.type === "cargo" || f.type === "cargo-containers") && f.max_cargo != null) {
        expect(html).toContain(`<dt>Payload</dt><dd>${formatNumber(payloadTonnes(f.max_cargo, f.weight_unit))}<span class="specs__unit"> t</span></dd>`);
      }
    }
    expect(text(html)).not.toMatch(/· (Freighter|Passenger) ·/);
    const bare = snapshot.fleet.filter((f) => !FLEET_INFO[f.code]?.livery && !f.image).length;
    expect(bare).toBeGreaterThan(0);
    expect(html.match(/fleet-card__media--empty/g)).toHaveLength(bare);
    expect(html.match(/>Specs and routes/g)).toHaveLength(snapshot.fleet.length);
    expect(html).not.toContain("Specs, range ring");
    // No "newest jet": a claim that goes stale the day another type joins the fleet.
    for (const [code, info] of Object.entries(FLEET_INFO)) expect(info.blurb, code).not.toMatch(/\bnewest\b/i);
  });

  it("services: each aircraft pill opens its own type page", () => {
    const html = renderToString(<ServicesPage snapshot={snapshot} />);
    const pills = [...html.matchAll(/<a class="chip chip--link" href="([^"]*)"/g)].map((m) => m[1]);
    expect(pills.length).toBeGreaterThan(1);
    for (const href of pills) expect(href).toMatch(/^#[/]fleet[/][A-Z0-9]+$/);
    expect(pills).toContain("#/fleet/C510");
    expect(html).not.toContain('href="#/fleet"');
  });

  it("in-page jumps: Contents links carry their section's address, and the jump targets take focus", () => {
    const html = renderToString(<HandbookPage snapshot={snapshot} />);
    const links = [...html.matchAll(/<a href="#[/]handbook[?]s=([a-z]+)">/g)].map((m) => m[1]);
    const sections = [...html.matchAll(/<section id="hb-([a-z]+)" class="hb-section" tabindex="-1">/g)].map((m) => m[1]);
    expect(links).toHaveLength(7);
    expect(links).toEqual(sections);
    expect(html).not.toContain('href="#/handbook"');
    const services = renderToString(<ServicesPage snapshot={snapshot} />);
    const shown = SERVICES.filter((s) => snapshot.airline.divisions.some((d) => d.name === s.division));
    expect(services.match(/<section id="service-[a-z-]+" class="page service" tabindex="-1"/g)).toHaveLength(shown.length);
    for (const page of [html, services]) expect(page).not.toMatch(/href="#[^/]/);
  });

  it("destinations: a group per big country and More countries, a jump button each, an announced count once counts are public", () => {
    // The airports of the routes with no end date, as the page lists them.
    const list = servedAirports({ routes: snapshot.routes.filter((r) => !r.end), airports: snapshot.airports });
    const groups = destinationGroups(list, list);
    const html = renderToString(<DestinationsPage snapshot={snapshot} />);
    // While the schedule is planned, the status line is in place but states no count until a search narrows the list.
    expect(html).toContain('<p class="filters__count" role="status"></p>');
    expect(html).not.toMatch(/<span class="tag">\d+<[/]span>/);
    const counted = renderToString(<DestinationsPage snapshot={ENTERED} />);
    expect(counted).toContain(`<p class="filters__count" role="status">${list.length} of ${list.length} airports</p>`);
    expect(counted).toMatch(/<span class="tag">\d+<[/]span>/);
    const headings = [...html.matchAll(/<h2 id="dest-[a-z0-9-]+" tabindex="-1">([^<]*)/g)].map((m) => m[1]?.trim());
    expect(headings).toEqual(groups.map((g) => g.title));
    const buttons = [...html.matchAll(/<button type="button" class="chip-button">([^<]*)<[/]button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(groups.map((g) => g.title));
    expect(html).not.toMatch(/href="#[^/]/);
    expect(html.match(/class="dest-card"/g)).toHaveLength(list.length);
    const more = groups.find((g) => g.title === MORE_COUNTRIES);
    expect(more?.items.length).toBeGreaterThan(0);
    // A card names its country in the More group, and its route count once the schedule has read back.
    const page = text(html);
    const countedPage = text(counted);
    for (const a of more?.items ?? []) {
      expect(countedPage).toContain(` ${a.airport?.country ?? "Other"} · ${a.routes} ${a.routes === 1 ? "route" : "routes"} `);
      expect(page).toContain(` ${a.airport?.country ?? "Other"} `);
    }
    expect(page).not.toMatch(/\d+ routes?\b/);
  });

  it("fleet: a Jump to button for each division, each leading to that division's heading", () => {
    const html = renderToString(<FleetPage snapshot={snapshot} />);
    const divisions = snapshot.airline.divisions.filter((d) => snapshot.fleet.some((f) => d.fleets.includes(f.code))).map((d) => d.name);
    expect(divisions.length).toBeGreaterThan(1);
    const group = html.match(/<div class="chips" role="group" aria-label="Jump to">(.*?)<[/]div>/)?.[1] ?? "";
    const buttons = [...group.matchAll(/<button type="button" class="chip-button">([^<]*)<[/]button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(divisions.map((name) => name.replace(/&/g, "&amp;")));
    // A visible label tells the jumps apart from the base filter; screen readers get the group's name instead.
    expect(group).toContain('<span class="chips__label" aria-hidden="true">Jump to</span>');
    for (const name of divisions) expect(html).toContain(`<h2 id="${fleetGroupId(name)}" tabindex="-1">`);
    expect(new Set(divisions.map(fleetGroupId)).size).toBe(divisions.length);
    expect(html).not.toMatch(/href="#[^/]/);
  });

  it("destinations on phones: the United States opens with its 12 busiest airports and a Show all button", () => {
    const list = servedAirports(snapshot);
    const us = destinationGroups(list, list)[0]!;
    expect(us.items.length).toBeGreaterThan(12);
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }) });
    try {
      const html = renderToString(<DestinationsPage snapshot={snapshot} />);
      const start = html.indexOf('<h2 id="dest-united-states"');
      const group = html.slice(start, html.indexOf("</div>", start));
      expect(group.match(/class="dest-card"/g)).toHaveLength(12);
      for (const a of us.items.slice(0, 12)) expect(group).toContain(`href="#/airport/${a.icao}"`);
      // The button states the group's size only once the schedule has read back from vAMSYS.
      expect(group).toContain(">Show all</button>");
      const counted = renderToString(<DestinationsPage snapshot={ENTERED} />);
      expect(counted.slice(counted.indexOf('<h2 id="dest-united-states"'))).toContain(`>Show all ${us.items.length}</button>`);
      expect(html.match(/class="dest-card"/g)).toHaveLength(list.length - us.items.length + 12);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("crew weather board: the counts, the airports that are not VFR, and a button for the rest", () => {
    const crew: Crew = JSON.parse(readFileSync(new URL("../public/data/crew.json", import.meta.url), "utf-8"));
    const board = weatherBoard(crew.airports);
    const html = renderToString(<WeatherBoard airports={crew.airports} />);
    expect(html).toContain(`<p class="muted wx-board__summary">${board.summary}</p>`);
    expect(html.match(/<li class="wx-tile /g) ?? []).toHaveLength(board.first.length);
    for (const [icao] of board.vfr) expect(html).not.toContain(`<strong>${icao}</strong>`);
    if (board.vfr.length) expect(html).toContain(`aria-expanded="false" aria-controls="wx-tiles">Show all ${board.first.length + board.vfr.length} airports</button>`);
  });

  it("crew weather: when the refresh fetched no weather, says so once, blames no airport and calls the runway the longest", () => {
    expect(text(renderToString(<NoWeather />))).toContain("Live weather couldn't be fetched on the last refresh.");
    const runway: CrewRunway = { id: "18", reciprocal: "36", heading_true_deg: 180, length_ft: 5500, width_ft: 100, surface: "ASP", elevation_ft: 860, wind: null };
    const calm: CrewAirport = { flight_category: null, clouds: [], metar: null, taf: null, runways: [runway, { ...runway, id: "36", reciprocal: "18", heading_true_deg: 0 }], preferred_runway: "18" };
    const none = renderToString(<AirportWeather icao="KTYQ" airport={calm} snapshot={snapshot} role="Departure" weatherOk={false} />);
    expect(text(none)).toContain("Weather unavailable on the last refresh");
    expect(text(none)).not.toContain("No current METAR");
    expect(none).not.toContain(">Favoured<");
    expect(none).toContain(">Longest<");
    // With weather in general but no report here, the airport's own report is missing.
    expect(text(renderToString(<AirportWeather icao="KTYQ" airport={calm} snapshot={snapshot} role="Departure" weatherOk />))).toContain("No current METAR for this airport");
    const reported: CrewAirport = { ...calm, flight_category: "VFR", metar: { raw: "KTYQ 151753Z 18008KT 10SM CLR 12/02 A3012", wind: { direction_deg: 180, speed_kt: 8, variable: false } } };
    const html = renderToString(<AirportWeather icao="KTYQ" airport={reported} snapshot={snapshot} role="Departure" weatherOk />);
    expect(html).toContain(">Favoured<");
    expect(html).not.toContain(">Longest<");
  });

  it("names repeated links by where they go, hides the arrows, and reads a leg as 'to'", () => {
    // Markup as served, without the comments React puts between adjacent text nodes.
    const render = (node: Parameters<typeof renderToString>[0]) => renderToString(node).replace(/<!-- -->/g, "");
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
    const leg = render(<Leg from="KIND" to="KLAS" snapshot={snapshot} />);
    expect(leg).toContain('<span class="leg__arrow" aria-hidden="true">→</span><span class="visually-hidden"> to </span>');
    expect(leg).not.toContain('aria-label="to"');
    const home = render(<HomePage snapshot={snapshot} />);
    for (const d of snapshot.airline.divisions) expect(home).toContain(`Sample itinerary<span class="visually-hidden">: ${esc(d.name)}</span> <span aria-hidden="true">→</span>`);
    const fleet = render(<FleetPage snapshot={snapshot} />);
    for (const f of snapshot.fleet) {
      expect(fleet).toContain(`Specs and routes<span class="visually-hidden"> for the ${esc(f.name)}</span> <span aria-hidden="true">→</span>`);
      expect(fleet).toContain(`On the map<span class="visually-hidden">: ${esc(f.name)} routes</span> <span aria-hidden="true">→</span>`);
    }
    const services = render(<ServicesPage snapshot={snapshot} />);
    const briefings = services.match(/Open the briefing<span class="visually-hidden"> for CRX[0-9]+<[/]span> <span aria-hidden="true">→<[/]span>/g) ?? [];
    expect(briefings.length).toBeGreaterThan(0);
    expect(briefings).toHaveLength((services.match(/Open the briefing/g) ?? []).length);
    const resources = render(<ResourcesPage snapshot={snapshot} />);
    // The vAMSYS pilot hub card shows only once the login link is set; SimBrief and Pegasus always.
    expect(resources.match(/<h3 class="h3"><a href="https:/g)).toHaveLength(snapshot.airline.pilot_login_url ? 3 : 2);
    expect(resources).not.toMatch(/<h2 class="h3"><a /);
  });
});

describe("texts follow the data", () => {
  it("names the KTYQ jets without counting them; lists a tour only once it exists on the new airline, and points to tours only then", () => {
    expect(snapshot.fleet.filter((f) => baseFor(f.code) === "KTYQ")).toHaveLength(KTYQ_TYPES.length);
    const services = text(renderToString(<ServicesPage snapshot={snapshot} />));
    expect(services).toContain("Light and mid-size jets at KTYQ, from the Mustang to the Citation");
    // The fleet page counts the types once the fleet has read back; the services list never types a count.
    expect(services).not.toContain(`${capital(numberWord(KTYQ_JETS.length))} light and mid-size jets`);
    const careers = renderToString(<CareersPage snapshot={snapshot} />);
    // No tour has read back on the new airline yet: no tour section, no count and no "coming soon".
    expect(TOURS).toEqual([]);
    expect(careers).not.toMatch(/tours? to fly|class="tour"/);
    expect(text(careers)).not.toMatch(/badge|Activities|coming soon/i);
    for (const item of NEWS) expect(`${item.title} ${item.body}`).not.toMatch(/badge|under Activities/i);
    const news = text(renderToString(<NewsPage snapshot={{ ...snapshot, events: [] }} />));
    expect(news).toContain("Events from vAMSYS will be listed here once the vAMSYS data connection is enabled. Until then, pilots find them under Events in Phoenix.");
    expect(news).not.toContain("Open tours");
    expect(news).not.toContain("scheduled yet");
    const live = text(renderToString(<NewsPage snapshot={{ ...snapshot, source: "vamsys", events: [] }} />));
    expect(live).toContain("No vAMSYS events are scheduled right now.");
  });

  it("promises no automatic acceptance or comment review until they read back, and a rejected PIREP keeps its hours", () => {
    const careers = text(renderToString(<CareersPage snapshot={snapshot} />));
    expect(careers).toContain("Pegasus files your PIREP when you shut down, and it appears in Phoenix with its status. A comment is optional.");
    expect(careers).toContain("A rejected PIREP keeps its hours but earns no points");
    expect(careers).not.toMatch(/Staff review every PIREP|accepted flights only|carries a comment|accepted automatically/);
    const proven = text(renderToString(<CareersPage snapshot={withFeatures(snapshot, { auto_accept: true })} />));
    expect(proven).toContain("A PIREP that trips no review rule is accepted automatically; a flagged one waits for a quick check by a person.");
  });

  it("counts the bases, ranks and divisions it names from the data, and words them as the copy did", () => {
    const ladder = snapshot.ranks.filter((r) => !r.honorary);
    // The airline as it is: the words the copy used to type by hand.
    expect([bases(snapshot).length, ladder.length, snapshot.airline.divisions.length]).toEqual([2, 6, 4]);
    const homeHtml = renderToString(<HomePage snapshot={snapshot} />);
    const home = text(homeHtml);
    for (const phrase of ["Two bases, one airline", "Two airports, real logic", "Six ranks from Cadet to Chief Pilot, earned", "Four divisions Pick your flying", "freighters across four divisions on one schedule."]) expect(home).toContain(phrase);
    expect(homeHtml).toContain('aria-label="Our two bases"');
    expect(text(renderToString(<CareersPage snapshot={snapshot} />))).toContain("Six ranks, earned with flight hours and accepted PIREPs.");
    expect(text(renderToString(<ServicesPage snapshot={snapshot} />))).toContain("Four kinds of flying, one airline");
    expect(text(renderToString(<PilotsPage snapshot={snapshot} />))).toContain("Indianapolis, two airports");
    expect(text(renderToString(<RoutesPage snapshot={snapshot} />))).toContain("Both bases and point-to-point");

    // Another airline: three bases, four ranks and three divisions. Every count follows the data.
    const hub = snapshot.hubs[0]!;
    const other: Snapshot = {
      ...snapshot,
      hubs: [{ ...hub, airports: [...hub.airports, "KBAF"] }, ...snapshot.hubs.slice(1)],
      ranks: ladder.slice(0, 4),
      airline: { ...snapshot.airline, divisions: snapshot.airline.divisions.slice(0, 3) },
    };
    const pages = [HomePage, CareersPage, ServicesPage, PilotsPage, RoutesPage].map((Page) => renderToString(<Page snapshot={other} />));
    const all = pages.map(text).join(" ");
    for (const phrase of [
      "Three bases, one airline", "Three airports, real logic", "Four ranks from Cadet to Senior Captain, earned", "Three divisions Pick your flying",
      "freighters across three divisions on one schedule.", "Four ranks, earned with flight hours", "Three kinds of flying, one airline",
      "Indianapolis, three airports", "All bases and point-to-point",
    ]) expect(all).toContain(phrase);
    expect(pages[0]).toContain('aria-label="Our three bases"');
    expect(all).not.toMatch(/\b(two bases|two airports|six ranks|four divisions|four kinds|both bases)\b/i);

    // No bases at all: neutral wording, and no base panel, instead of "zero".
    const baseless: Snapshot = { ...snapshot, hubs: [] };
    const [homeHtml0, ...rest] = [HomePage, PilotsPage, DestinationsPage].map((Page) => renderToString(<Page snapshot={baseless} />));
    const none = [homeHtml0!, ...rest].map(text).join(" ");
    expect(none).not.toMatch(/\bzero\b/i);
    expect(homeHtml0).not.toContain("hero__panel");
    expect(none).toContain("the planned schedule for our new vAMSYS airline, on one career path.");
    expect(none).toContain("Real airports, real logic");
    // The planned Destinations lede names no bases and no count.
    expect(none).toContain("Every airport on the planned schedule for our new vAMSYS airline. Each one has a page");
    expect(text(renderToString(<DestinationsPage snapshot={{ ...baseless, airline: { ...baseless.airline, schedule_status: "entered" } }} />))).toMatch(/\d+ destinations[.] Every airport Crossroads flies to/);
    expect(none).not.toMatch(/Indianapolis, \w+ airports?\b/);
  });

  it("renders the join flow's steps and counts the SOP rules it lists", () => {
    const pilots = renderToString(<PilotsPage snapshot={snapshot} />);
    const steps = pilots.match(/<li class="walkthrough__step">/g)?.length ?? 0;
    expect(steps).toBe(joinSteps(snapshot).length);
    expect(joinSteps(snapshot).map((step) => step.title)).toEqual(["Register", "Install Pegasus ACARS", "Pick your first flight", "Fly it and file it"]);
    const resources = renderToString(<ResourcesPage snapshot={snapshot} />);
    const start = resources.indexOf('<ol class="sop-brief">');
    const rules = resources.slice(start, resources.indexOf("</ol>", start)).match(/<li>/g)?.length ?? 0;
    expect(rules).toBeGreaterThan(1);
    expect(text(resources)).toContain(`SOPs in brief The ${numberWord(rules)} rules`);
  });

  it("counts a base's routes as its destinations card does, and the destinations apart from the bases", () => {
    const baseList = bases(snapshot);
    const list = servedAirports(snapshot);
    const home = text(renderToString(<HomePage snapshot={snapshot} />));
    const entered: Snapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } };
    const enteredHome = text(renderToString(<HomePage snapshot={entered} />));
    for (const icao of baseList) {
      const routes = snapshot.routes.filter((r) => r.from === icao || r.to === icao).length;
      expect(list.find((a) => a.icao === icao)?.routes).toBe(routes);
      // The base panel counts only once the schedule has read back from vAMSYS.
      expect(home).not.toContain("types based here");
      expect(enteredHome).toContain(`${snapshot.fleet.filter((f) => baseFor(f.code) === icao).length} types based here · ${routes} routes`);
    }
    // The planned schedule states no count. Once it reads back, the counts never say "routes from
    // Indianapolis": many routes touch neither base.
    const pitch = heroPitch(snapshot);
    expect(home).toContain(pitch);
    expect(pitch).toContain(`the planned schedule for our new vAMSYS airline, based at ${numberWord(baseList.length)} Indianapolis airports, on one career path.`);
    expect(pitch).not.toMatch(/\d[\d,]* (routes?|aircraft types?|countries)/);
    const enteredPitch = heroPitch(entered);
    expect(enteredPitch).toContain(`${snapshot.fleet.length} aircraft types, ${networkFacts(snapshot).routes} routes across ${networkFacts(snapshot).countries} countries and territories, based at ${numberWord(baseList.length)} Indianapolis airports`);
    expect(enteredPitch).not.toMatch(/routes?[^.]{0,40}from (Indianapolis|KIND|KTYQ|two Indianapolis)|most of them/);
    expect(enteredPitch).not.toContain("planned");
    const destinations = networkFacts(snapshot).destinations;
    expect(destinations).toBe(list.length - baseList.length);
    // The Destinations lede counts them once the schedule has read back; until then it names the bases only.
    const page = text(renderToString(<DestinationsPage snapshot={entered} />));
    expect(page).toContain(`${destinations} destinations plus our ${numberWord(baseList.length)} Indianapolis bases. Every airport Crossroads flies to`);
    const planned = text(renderToString(<DestinationsPage snapshot={snapshot} />));
    expect(planned).toContain(`Every airport on the planned schedule for our new vAMSYS airline, our ${numberWord(baseList.length)} Indianapolis bases included.`);
    expect(planned).not.toMatch(/\d[\d,]* (destinations|airports)/);
  });

  it("names the longest leg's airports in the order it flies them", () => {
    const { longest } = networkStats(snapshot);
    if (!longest) throw new Error("the snapshot has no routes");
    const name = (icao: string) => snapshot.airports[icao]?.name ?? icao;
    const home = text(renderToString(<HomePage snapshot={snapshot} />));
    expect(home).toContain(`Longest leg ${routeKey(longest)} ${name(longest.from)} to ${name(longest.to)} · ${formatNumber(longest.distance_nm)} nm`);
  });

  it("labels the country figure 'Countries and territories' and defines international by the 50 states", () => {
    const stats = networkStats(snapshot);
    const countries = networkFacts(snapshot).countries;
    expect(stats.countries).toBe(countries);
    // The Stats header facts only once the schedule has read back from vAMSYS.
    const page = renderToString(<StatsPage snapshot={ENTERED} />);
    expect(page).toContain(`<dt>Countries and territories</dt><dd>${countries}</dd>`);
    expect(text(page)).toContain("International means at least one end outside the 50 states.");
    expect(renderToString(<StatsPage snapshot={snapshot} />)).not.toContain("<dt>Countries and territories</dt>");
    // Home and About state the network counts only once the schedule has read back from vAMSYS.
    const entered: Snapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" }, stats: { ...snapshot.stats, all_time: null } };
    const home = renderToString(<HomePage snapshot={entered} />);
    expect(home).toContain(`<span class="stat__value">${countries}</span><span class="stat__label">Countries and territories</span>`);
    expect(renderToString(<AboutPage snapshot={entered} />)).toContain(`<dt>Countries and territories</dt><dd>${countries}</dd>`);
    expect(renderToString(<HomePage snapshot={snapshot} />)).not.toContain('class="stat__label"');
    expect(renderToString(<AboutPage snapshot={snapshot} />)).not.toContain("<dt>Routes</dt>");
  });

  it("dates news day first with the month in full; the type table says 'Type code'", () => {
    const card = text(renderToString(<NewsCard item={{ date: "2026-11-11", kind: "News", title: "Title", body: "Body" }} />));
    expect(card).toContain("11 November 2026");
    expect(card).not.toContain("Nov 11");
    for (const f of snapshot.fleet) {
      const html = renderToString(<TypePage snapshot={snapshot} code={f.code} />);
      expect(html).toContain(`<th scope="row">Type code</th><td>${f.code}</td>`);
      expect(html).not.toContain("ICAO type");
    }
  });

  it("carries no news from the first airline; a network item, once there is one, names the current count", () => {
    expect(NEWS.filter((n) => /2026-11-1[0-5]/.test(n.date))).toEqual([]);
    const network = NEWS.find((n) => n.kind === "Network");
    if (network) expect(network.title).toContain(String(networkFacts(snapshot).routes));
    for (const item of NEWS) expect(`${item.title} ${item.body}`).not.toMatch(/[0-9] routes?[^.]{0,40}from (Indianapolis|KIND|KTYQ|two Indianapolis)/);
    const home = text(renderToString(<HomePage snapshot={snapshot} />));
    expect(home).not.toMatch(/Network now [0-9]+ routes|From the ops desk/);
    // The Midway hop is the schedule's own block time; the 777F clause only while a 777F flies to Leipzig.
    expect(home).toContain(rangeLine(snapshot));
    expect(rangeLine({ routes: [] })).toBe("Fly a short hop to Midway in the morning.");
  });

  it("says 'fictional' in the first screen", () => {
    expect(renderToString(<HomePage snapshot={snapshot} />)).toContain('<p class="eyebrow eyebrow--on-ink">Fictional virtual airline for flight simulation · Indianapolis, Indiana</p>');
  });
});

describe("flights flown by automation", () => {
  const inAir = (callsign: string, automation?: boolean): LiveFlight => ({
    callsign, flight_number: null, from: "KTYQ", to: "KMDW", phase: "Cruise", aircraft: "PRM1", aircraft_name: null, registration: null, pilot: null, rank: null, network: null,
    lat: 41, lon: -87, altitude_ft: 25000, groundspeed_kt: 400, heading: 300, route_nm: 150, remaining_nm: 60, eta: null, ...(automation === undefined ? {} : { automation }),
  });
  const landed = (callsign: string, automation?: boolean): RecentFlight => ({
    callsign, flight_number: null, from: "KMDW", to: "KTYQ", aircraft: "C510", landing_rate: -97, duration_min: 40, landed: snapshot.generated_at, ...(automation === undefined ? {} : { automation }),
  });
  // The visible words, then the sentence a screen reader hears with them.
  // "Monitored by him" is true of a flight in the air and of one that has landed.
  const label = `<span class="tag tag--automation">${AUTOMATION_LABEL}<span class="visually-hidden">: one of the founder&#x27;s own flights, flown with his automation tools and monitored by him</span></span>`;
  const count = (html: string) => html.split(label).length - 1;
  const busy: Snapshot = { ...snapshot, live: [inAir("CRX115", true), inAir("CRX301", false), inAir("CRX302")], recent_flights: [landed("CRX116", true), landed("CRX303", false), landed("CRX304")] };

  it("labels a listed flight on the live board, the live cards and the latest flights, with words for screen readers", () => {
    expect(AUTOMATION_LABEL).toBe("Flown by automation");
    const live = renderToString(<LivePage snapshot={busy} />);
    // The live board's CRX115 row, and the activity feed's CRX115 (in the air) and CRX116 (landed).
    expect(count(live)).toBe(3);
    const row = live.slice(live.indexOf("<strong>CRX115</strong>"));
    expect(row.indexOf(label)).toBeLessThan(row.indexOf("</tr>"));
    const feed = live.slice(live.indexOf("Now and recent"));
    expect(count(feed)).toBe(2);
    const home = renderToString(<HomePage snapshot={busy} />);
    // One live card (CRX115) and one latest-flights row (CRX116).
    expect(count(home)).toBe(2);
    expect(home.slice(home.indexOf("<strong>CRX116</strong>")).indexOf(label)).toBeLessThan(home.slice(home.indexOf("<strong>CRX116</strong>")).indexOf("</tr>"));
  });

  it("hands the live maps the same routes array on every render, so a re-render does not redraw them", () => {
    expect(liveMapRoutes(busy)).toBe(liveMapRoutes(busy));
    expect(liveMapRoutes(busy)).toBe(liveMapRoutes({ ...busy }));
    expect(liveMapRoutes(busy)).toHaveLength(0);
    expect(liveMapRoutes(snapshot)).toBe(snapshot.routes);
  });

  it("gives the positions their age on the live board, and promises no refresh the data cannot keep", () => {
    const live = text(renderToString(<LivePage snapshot={busy} />));
    expect(live).toContain("3 flights are in progress. Positions as of");
    // The page re-reads the snapshot every minute, but positions change only when the scheduled job runs.
    expect(live).not.toContain("refreshes every minute");
  });

  it("puts the label on its own line: its rule comes after the base tag rule it overrides", () => {
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf-8").split("\n");
    const base = css.findIndex((line) => line.startsWith(".tag {"));
    const own = css.findIndex((line) => line.startsWith(".tag--automation {"));
    expect(base).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(base);
    expect(css[own]).toContain("display: flex;");
  });

  it("names the label in the live map's plane tooltip and marker title too", () => {
    const [listed, other] = busy.live;
    if (!listed || !other) throw new Error("the test flights are missing");
    expect(flightTooltip(listed)).toBe(`<strong>CRX115</strong><br>KTYQ → KMDW<br>PRM1 · ${formatFeet(25000)}<br>${AUTOMATION_LABEL}`);
    expect(flightTitle(listed)).toBe("CRX115 KTYQ to KMDW, flown by automation");
    expect(flightTooltip(other)).not.toContain(AUTOMATION_LABEL);
    expect(flightTitle(other)).toBe("CRX301 KTYQ to KMDW");
  });

  it("labels nothing that is not listed", () => {
    const quiet: Snapshot = { ...busy, live: busy.live.map((f) => ({ ...f, automation: false })), recent_flights: busy.recent_flights.map((f) => ({ ...f, automation: undefined })) };
    for (const html of [renderToString(<LivePage snapshot={quiet} />), renderToString(<HomePage snapshot={quiet} />)]) expect(html).not.toContain("tag--automation");
  });

  it("discloses on the Live page that the founder flies some of his own flights with automation he monitors", () => {
    expect(AUTOMATION_DISCLOSURE).toBe("Some of the founder's own flights are flown with his automation tools, which he monitors.");
    for (const s of [snapshot, busy]) expect(text(renderToString(<LivePage snapshot={s} />))).toContain(AUTOMATION_DISCLOSURE);
  });

  it("lists no flight of the first airline in automation_flights; every entry names a vAMSYS record", () => {
    const config = JSON.parse(readFileSync(new URL("../../site.config.json", import.meta.url), "utf-8"));
    const listed: { booking_id?: unknown; pirep_id?: unknown; note?: string }[] = config.automation_flights;
    expect(listed.filter((e) => /^CRX1(15|16|21) /.test(e.note ?? ""))).toEqual([]);
    const whole = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0;
    for (const entry of listed) expect(whole(entry.booking_id) || whole(entry.pirep_id), JSON.stringify(entry)).toBe(true);
  });
});

describe("the Discord link", () => {
  // A stand-in address for the test only: the tests do not depend on the real invite in site.config.json.
  const invite = "https://discord.example/crossroads";
  // The link shows once both are set: the invite, and features.discord for the open server.
  const withDiscord: Snapshot = withFeatures({ ...snapshot, airline: { ...snapshot.airline, discord_url: invite } }, { discord: true });
  const everyPage = (s: Snapshot) => [
    ...[HomePage, FleetPage, RoutesPage, DestinationsPage, ServicesPage, PlanPage, LivePage, CareersPage, HandbookPage, ResourcesPage, StatsPage, CrewPage, NewsPage, AboutPage, PilotsPage, NotFoundPage].map((Page) => renderToString(<Page snapshot={s} />)),
    renderToString(<AirportPage snapshot={s} icao="KIND" />),
    renderToString(<TypePage snapshot={s} code="C510" />),
    renderToString(<RoutePage snapshot={s} route={findRoute(s, "CRX115")} />),
    renderToString(<Footer snapshot={s} />),
  ];

  it("shows nothing about Discord until both the invite and features.discord are set", () => {
    const config = JSON.parse(readFileSync(new URL("../../site.config.json", import.meta.url), "utf-8"));
    // The owner's invite may sit in the config before the server opens; the site shows it only with features.discord.
    if (config.discord_url !== null) expect(config.discord_url).toMatch(/^https:\/\/discord\.gg\/\w+$/);
    const withoutDiscord: Snapshot = { ...snapshot, airline: { ...snapshot.airline, discord_url: null } };
    const inviteOnly: Snapshot = withFeatures({ ...snapshot, airline: { ...snapshot.airline, discord_url: invite } }, { discord: false });
    const switchOnly: Snapshot = withFeatures(withoutDiscord, { discord: true });
    for (const s of [withoutDiscord, inviteOnly, switchOnly]) {
      for (const html of [...everyPage(s), renderToString(<Footer snapshot={null} />)]) expect(html).not.toMatch(/discord/i);
    }
  });

  it("links Join the Discord on the join page and in the footer once discord_url is set", () => {
    expect(DISCORD_LABEL).toBe("Join the Discord");
    const link = `href="${invite}" rel="noopener">${DISCORD_LABEL}</a>`;
    expect(renderToString(<PilotsPage snapshot={withDiscord} />)).toContain(`<a class="button button--ghost" ${link}`);
    expect(renderToString(<Footer snapshot={withDiscord} />)).toContain(`<li><a ${link}</li>`);
    // Only those two places link it.
    expect(everyPage(withDiscord).filter((html) => html.includes(invite))).toHaveLength(2);
  });
});

describe("where the data comes from", () => {
  it("calls the preview the planned schedule until it is compared with vAMSYS, and claims no refresh cadence it cannot keep", () => {
    expect(snapshot.source).toBe("preview");
    expect(snapshot.airline.schedule_status).toBe("planned");
    const footer = text(renderToString(<Footer snapshot={snapshot} />));
    expect(footer).toContain("Planned schedule · weather refreshed");
    expect(footer).not.toContain("copied from vAMSYS");
    const about = text(renderToString(<AboutPage snapshot={snapshot} />));
    expect(about).toContain("the schedule, fleet and ranks here are the plan for our new vAMSYS airline");
    expect(about).not.toContain("snapshot of our vAMSYS data");
    const entered: Snapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } };
    expect(text(renderToString(<Footer snapshot={entered} />))).toContain("Schedule copied from vAMSYS · weather refreshed");
    expect(text(renderToString(<AboutPage snapshot={entered} />))).toContain("a copy of what is published in vAMSYS, updated when it changes; the weather is refreshed several times a day");
    // GitHub runs the scheduled job hours apart, not every 20 minutes as its cron asks.
    expect(about).not.toContain("every 20 minutes");
    const live: Snapshot = { ...snapshot, source: "vamsys" };
    expect(text(renderToString(<Footer snapshot={live} />))).toContain("Live data from vAMSYS · updated");
    const liveAbout = text(renderToString(<AboutPage snapshot={live} />));
    expect(liveAbout).toContain("snapshot of our vAMSYS data several times a day: schedule");
    expect(liveAbout).not.toContain("every 20 minutes");
    const crew = text(renderToString(<CrewPage snapshot={snapshot} />));
    expect(crew).toContain("Briefings are rebuilt with the latest weather several times a day, and each one shows when it was built.");
    expect(crew).not.toContain("every 20 minutes");
    expect(text(renderToString(<Footer snapshot={{ ...snapshot, source: "sample" }} />))).toContain("Sample data only · updated");
  });

  it("explains on the privacy page what the site loads and stores, who hosts it and how pilot IDs are shown", () => {
    const page = text(renderToString(<PrivacyPage />));
    for (const paragraph of PRIVACY_PARAGRAPHS) expect(page).toContain(paragraph.replace(/&/g, "&"));
    expect(page).toContain("The site is hosted on GitHub Pages.");
    expect(page).toContain("no cookies, no analytics and no tracking");
    expect(renderToString(<Footer snapshot={snapshot} />)).toContain('<a href="#/privacy">Privacy</a>');
    expect(renderToString(<PilotsPage snapshot={snapshot} />)).toContain('<a href="#/privacy">privacy page</a>');
  });
});

describe("when data cannot be loaded", () => {
  it("says runway data is unavailable once crew.json fails, instead of loading for ever, and tries again next time", async () => {
    const crew: Crew = JSON.parse(readFileSync(new URL("../public/data/crew.json", import.meta.url), "utf-8"));
    const failing = () => Promise.reject(new Error("crew briefing request failed (503)"));
    await expect(sharedCrew(failing)).rejects.toThrow("503");
    // The failed request is forgotten, so the next page asks again.
    await expect(sharedCrew(async () => crew)).resolves.toBe(crew);
    expect(runwayNote(null, true)).toBe("Runway data is unavailable right now. Try again later.");
    expect(runwayNote(null, false)).toBe("Loading runway data…");
    expect(runwayNote(crew, false)).toBe("No runway data on file for this airport.");
  });

  it("shares crew.json between the pages for 20 minutes, then asks again", async () => {
    const crew: Crew = JSON.parse(readFileSync(new URL("../public/data/crew.json", import.meta.url), "utf-8"));
    let calls = 0;
    const loader = async () => { calls += 1; return crew; };
    // A day ahead, so the request the test above left behind has expired.
    const t0 = Date.now() + 86_400_000;
    await expect(sharedCrew(loader, () => t0)).resolves.toBe(crew);
    await sharedCrew(loader, () => t0 + 60_000);
    expect(calls).toBe(1);
    await sharedCrew(loader, () => t0 + 21 * 60_000);
    expect(calls).toBe(2);
    // Leave nothing cached for later tests: an expired slot, then a failure that is forgotten.
    await expect(sharedCrew(() => Promise.reject(new Error("gone")), () => t0 + 42 * 60_000)).rejects.toThrow("gone");
  });

  it("Crew Tools says briefings are unavailable in plain words, with a retry and the technical reason folded away", () => {
    const html = renderToString(<CrewError error="crew briefing request failed (503)" onRetry={() => undefined} />);
    expect(text(html)).toContain("Briefings are unavailable right now. The route and fleet pages still work.");
    expect(html).toContain(">Try again</button>");
    expect(html).toContain('<details class="error-detail"><summary>Technical detail</summary>');
    expect(html).not.toMatch(/<p>Briefings[^<]*503/);
  });

  it("tells visitors in plain words, with the technical reason folded away", () => {
    const html = renderToString(<DataError error="snapshot request failed (503)" onRetry={() => undefined} />);
    expect(text(html)).toContain("We couldn't load the latest airline data. Please try again shortly.");
    expect(html).toContain('<details class="error-detail"><summary>Technical detail</summary>');
    expect(html).not.toMatch(/<p class="lede">[^<]*503/);
  });
});

describe("approach cards", () => {
  it("show London City's steep glide path, the descent rate it needs and a note to check the chart", () => {
    const steep: ApproachCard = {
      runway: { identifier: "09", glide_path_deg: 5.5 },
      aircraft: { approach_speed_kt: 120 },
      target_gates: [{ distance_to_threshold_nm: 5, height_above_threshold_ft: 2975.3 }],
      warnings: [{ code: "approach.steep", message: "Steep approach: 5.5° glide path. Check the chart for the intercept altitude." }],
    };
    const html = text(renderToString(<Approach card={steep} icao="EGLC" />));
    expect(html).toContain("5.5° glide path");
    expect(html).toContain("≈1,170 fpm (no wind)");
    expect(html).toContain("Steep approach: 5.5° glide path. Check the chart for the intercept altitude.");
    const usual = text(renderToString(<Approach card={{ ...steep, runway: { identifier: "24", glide_path_deg: 3 }, warnings: [] }} icao="KTEB" />));
    expect(usual).toContain("≈640 fpm (no wind)");
    expect(usual).not.toContain("Steep approach");
  });
});

describe("route meta descriptions", () => {
  it("count one aircraft type in the singular and put a comma in long distances", () => {
    const short = findRoute(snapshot, "CRX751");
    const long = findRoute(snapshot, "CRX445");
    if (!short || !long) throw new Error("CRX751 or CRX445 is missing");
    expect(routeDescription(short, snapshot)).toMatch(/Planned for 1 aircraft type[.]$/);
    expect(routeDescription(long, snapshot)).toContain(`, ${formatNumber(long.distance_nm)} nm, about `);
    expect(long.distance_nm).toBeGreaterThanOrEqual(1000);
    expect(routeDescription(long, snapshot)).toMatch(/\d,\d{3} nm/);
    expect(routeDescription(long, snapshot)).toMatch(/for \d+ aircraft types[.]$/);
  });

  it("offers booking only when both the schedule and the portal link are available", () => {
    const route = snapshot.routes[0]!;
    const open: Snapshot = { ...ENTERED, airline: { ...ENTERED.airline, pilot_login_url: LOGIN_FIXTURE } };
    const plannedWithLink: Snapshot = { ...snapshot, airline: { ...snapshot.airline, pilot_login_url: LOGIN_FIXTURE } };
    for (const closed of [snapshot, ENTERED, plannedWithLink]) {
      expect(routeDescription(route, closed)).not.toContain("Bookable");
      const html = renderToString(<RoutePage snapshot={closed} route={route} />);
      expect(html).toContain('href="#/pilots"');
      expect(html).toContain("How to join");
      expect(html).not.toContain("Book on vAMSYS");
    }
    expect(routeDescription(route, open)).toContain("Bookable on vAMSYS");
    const html = renderToString(<RoutePage snapshot={open} route={route} />);
    expect(html).toContain(`href="${LOGIN_FIXTURE}"`);
    expect(html).toContain("Book on vAMSYS");
  });
});

describe("the weekly group flight", () => {
  const sunday: GroupFlight = { weekday: "Sunday", utc: "20:00" };
  const REGISTER = "https://vamsys.io/register/crossroads";
  const at = (generated_at: string, group_flight: GroupFlight | null, join_url: string | null = null): Snapshot =>
    ({ ...snapshot, generated_at, events: [], airline: { ...snapshot.airline, group_flight, join_url } });

  it("comes from one value in site.config.json, shown in UTC and Indianapolis time", () => {
    const config = JSON.parse(readFileSync(new URL("../../site.config.json", import.meta.url), "utf-8"));
    expect(config.group_flight).toEqual({ ...sunday, window_end_utc: "21:30", automation: false });
    // The sync drops "automation" while it is false.
    expect(snapshot.airline.group_flight).toEqual({ ...sunday, window_end_utc: "21:30" });
    // Indianapolis keeps daylight saving, so 20:00Z is 15:00 there in winter and 16:00 in summer.
    expect(weeklyTime(sunday, new Date("2026-11-12T12:00:00Z"))).toBe("Sundays at 20:00Z (15:00 in Indianapolis)");
    expect(weeklyTime(sunday, new Date("2027-07-01T12:00:00Z"))).toBe("Sundays at 20:00Z (16:00 in Indianapolis)");
    // The next one: later the same Sunday, or the Sunday after once it has started.
    expect(nextWeekly(sunday, new Date("2026-11-12T12:00:00Z"))?.toISOString()).toBe("2026-11-15T20:00:00.000Z");
    expect(nextWeekly(sunday, new Date("2026-11-15T19:59:00Z"))?.toISOString()).toBe("2026-11-15T20:00:00.000Z");
    expect(nextWeekly(sunday, new Date("2026-11-15T20:01:00Z"))?.toISOString()).toBe("2026-11-22T20:00:00.000Z");
    // A UTC time that falls on another day in Indianapolis names that day.
    expect(weeklyTime({ weekday: "Monday", utc: "02:00" }, new Date("2026-11-12T12:00:00Z"))).toBe("Mondays at 02:00Z (Sunday 21:00 in Indianapolis)");
    for (const bad of [{ weekday: "Sun", utc: "20:00" }, { weekday: "Sunday", utc: "8pm" }, { weekday: "Sunday", utc: "24:00" }]) expect(weeklyTime(bad, new Date())).toBeNull();
    // The first one, once its date is set.
    expect(firstWeekly({ ...sunday, first: "2026-11-22" })?.toISOString()).toBe("2026-11-22T20:00:00.000Z");
    expect(firstWeekly(sunday)).toBeNull();
    expect(utcDayMonth(new Date("2026-11-22T20:00:00Z"))).toBe("Sunday 22 November");
  });

  it("is in the future tense until the first one starts, and never promises the very next Sunday", () => {
    const when = "Sundays at 20:00Z (15:00 in Indianapolis)";
    expect(groupFlightNote(at("2026-11-12T19:00:00Z", sunday))).toBe(`A weekly group flight on ${when} starts once registration opens, and the founder will fly it every week.`);
    // Registration open, no first date yet: soon, not next Sunday.
    expect(groupFlightNote(at("2026-11-14T12:00:00Z", sunday, REGISTER))).toBe(`A weekly group flight on ${when} starts soon; its first date will be posted here, and the founder will fly it every week.`);
    // A first date: that date until it starts, then the present tense.
    const first: GroupFlight = { ...sunday, first: "2026-11-22" };
    for (const join of [null, REGISTER]) {
      expect(groupFlightNote(at("2026-11-14T12:00:00Z", first, join))).toBe(`A weekly group flight on ${when} starts on Sunday 22 November, and the founder will fly it every week.`);
    }
    expect(groupFlightNote(at("2026-11-22T19:59:00Z", first, REGISTER))).toContain("starts on Sunday 22 November");
    expect(groupFlightNote(at("2026-11-22T20:00:00Z", first, REGISTER))).toBe(`The weekly group flight is on ${when}, and the founder flies it every week.`);
    for (const s of [at("2026-11-12T19:00:00Z", sunday), at("2026-11-14T12:00:00Z", first, REGISTER)]) expect(groupFlightNote(s)).not.toMatch(/founder flies/);
  });

  it("has its own heading on the News page, above the vAMSYS events", () => {
    const page = text(renderToString(<NewsPage snapshot={at(snapshot.generated_at, sunday)} />));
    expect(page).toMatch(/Every week Group flight A weekly group flight on Sundays at 20:00Z [(]1[56]:00 in Indianapolis[)] starts once registration opens/);
    const events = page.indexOf("From vAMSYS Events");
    expect(events).toBeGreaterThan(page.indexOf("Every week Group flight"));
    expect(page.slice(events)).not.toMatch(/group flight/i);
    expect(page.slice(events)).toContain("Events from vAMSYS will be listed here once the vAMSYS data connection is enabled. Until then, pilots find them under Events in Phoenix.");
    // With no group flight set, nothing about one.
    const none = at(snapshot.generated_at, null);
    expect(groupFlightNote(none)).toBeNull();
    expect(text(renderToString(<NewsPage snapshot={none} />))).not.toContain("Every week Group flight");
  });
});

describe("the KTYQ base rule", () => {
  // KTYQ is where the light and mid-size jets fly from. The Piper M600 is listed there with the
  // Executive division, but its only routes are its own hop between Westfield-Barnes and Hartford,
  // so no sentence that says what works from KTYQ names it: the M600 gets a sentence of its own.
  const M600 = /\bM600\b/;
  const KTYQ = /\b(KTYQ|Indianapolis Executive)\b/;
  // How the site words the base rule: what KTYQ takes or fits, what works, lives or starts there, and
  // everything larger at KIND.
  const RULE = /everything (larger|bigger)|larger aircraft|base rules?|right base|\btakes\b|sized for|fits our|\b(work|works|live|lives|start|starts)\b/i;
  // Sentences within each block (paragraph, list item, cell, heading), so neighbouring cards never run into one sentence.
  const BLOCK_END = /<\/(?:p|li|h[1-6]|dd|dt|td|th|caption|figcaption|summary|div|section|article|aside|header|footer|nav|ul|ol|dl|table|tr|blockquote)>/i;
  const ruleSentences = (html: string) =>
    html.split(BLOCK_END).flatMap((block) => text(block).trim().split(/(?<=[.!?])\s+/)).filter((s) => KTYQ.test(s) && RULE.test(s));
  const touchesKtyq = (code: string) => snapshot.routes.filter((r) => r.types.includes(code) && (r.from === "KTYQ" || r.to === "KTYQ"));

  it("is where the jets fly from; the M600 listed there flies only its own hop", () => {
    expect(baseFor("M600")).toBe("KTYQ");
    expect([...KTYQ_JETS]).toEqual(KTYQ_TYPES.filter((code) => !["M600", "P46T"].includes(code)));
    // The Piper M500 turboprop is a KTYQ type that does fly from KTYQ, but it is not one of the jets.
    expect(touchesKtyq("P46T").length).toBeGreaterThan(0);
    expect(FLEET_INFO.P46T!.role).toMatch(/turboprop/i);
    expect(KTYQ_JETS).toContain("C680");
    expect(baseFor("C680")).toBe("KTYQ");
    for (const code of KTYQ_JETS) {
      expect(touchesKtyq(code).length, code).toBeGreaterThan(0);
      expect(FLEET_INFO[code]?.role, code).not.toMatch(/turboprop/i);
    }
    expect(touchesKtyq("M600")).toHaveLength(0);
    expect(snapshot.routes.filter((r) => r.types.includes("M600")).map((r) => `${r.callsign} ${r.from}-${r.to}`)).toEqual(["CRX751 KBAF-KBDL", "CRX752 KBDL-KBAF"]);
    expect(FLEET_INFO.M600!.role).toMatch(/turboprop/i);
  });

  it("never names the M600 where a page says what works from KTYQ", () => {
    const pages: [string, string][] = [
      ["home", renderToString(<HomePage snapshot={snapshot} />)],
      ["fleet", renderToString(<FleetPage snapshot={snapshot} />)],
      ["pilots", renderToString(<PilotsPage snapshot={snapshot} />)],
      ["services", renderToString(<ServicesPage snapshot={snapshot} />)],
      ["careers", renderToString(<CareersPage snapshot={snapshot} />)],
      ["handbook", renderToString(<HandbookPage snapshot={snapshot} />)],
      ["about", renderToString(<AboutPage snapshot={snapshot} />)],
      ["news", renderToString(<NewsPage snapshot={snapshot} />)],
      ["resources", renderToString(<ResourcesPage snapshot={snapshot} />)],
      ["plan", renderToString(<PlanPage snapshot={snapshot} />)],
      ["airport", renderToString(<AirportPage snapshot={snapshot} icao="KTYQ" />)],
    ];
    const stating: string[] = [];
    for (const [name, html] of pages) {
      for (const sentence of ruleSentences(html)) {
        stating.push(name);
        expect(sentence, name).not.toMatch(M600);
      }
    }
    // The scan finds the rule wherever the site states it, so a page cannot pass by saying it differently.
    for (const name of ["home", "fleet", "pilots", "handbook", "about", "resources", "plan"]) expect(stating, name).toContain(name);
    // It catches the wording it replaced.
    for (const old of [
      "Light and mid-size aircraft, from the Piper M600 to the Citation X, start and end at Indianapolis Executive, KTYQ.",
      "KTYQ takes light and mid-size aircraft, from the Piper M600 to the Citation X.",
      "Light and mid-size aircraft (Piper M600, Mustang, Premier IA, CJ4, Learjet 35A, Phenom 300E, Hawker 800XP, Citation X) work from Indianapolis Executive, KTYQ.",
    ]) expect(ruleSentences(`<p>${old}</p>`).some((s) => M600.test(s)), old).toBe(true);
  });

  it("says where the M600 flies wherever the rule is set out in full", () => {
    const rule = SOP_RULES.find((r) => r.title === "Right base, right aircraft");
    // A base-rule NOTAM, once the new airline's NOTAM is published, says it in full too.
    const notam = NEWS.find((n) => n.kind === "NOTAM" && n.title.startsWith("Base rule"));
    const executive = snapshot.airline.divisions.find((d) => d.base === "KTYQ");
    const service = SERVICES.find((s) => s.division === executive?.name);
    if (!rule || !executive || !service) throw new Error("the base rule or the Executive division is missing");
    const faq = text(renderToString(<PilotsPage snapshot={snapshot} />));
    const handbook = text(renderToString(<HandbookPage snapshot={snapshot} />));
    for (const copy of [rule.body, ...(notam ? [notam.body] : []), executive.summary ?? "", service.points.join(" | "), faq, handbook]) {
      expect(copy).toMatch(/Piper M600[^.|]* between Westfield-Barnes and Hartford/);
      // The Piper M500 gets its own sentence too, after the jets and before the M600.
      expect(copy).toMatch(/Piper M500 turboprop[^.|]* shorter executive routes/);
    }
    expect(handbook).toContain("The Piper M600 flies only its own pair, CRX751/752 between Westfield-Barnes and Hartford");
    for (const line of [...(notam ? [notam.title] : []), service.pitch]) expect(line).toMatch(/\bjets\b/);
  });

  it("says the M600 flies only its own hop while, and only while, the schedule gives it exactly CRX751/752", () => {
    const m600 = snapshot.routes.filter((r) => r.types.includes("M600")).map((r) => r.callsign ?? "").sort();
    const ownHop = m600.join() === "CRX751,CRX752";
    // Every way the site says it: "flies only its own hop/pair", "its own hop", the blurb's "short hop".
    const OWN = /M600[^.|]*(only its own|its own hop|own hop|own pair)|flies the short hop between Westfield-Barnes/;
    const copy = [
      ...SOP_RULES.map((r) => r.body),
      ...SERVICES.flatMap((s) => s.points),
      FLEET_INFO.M600?.blurb ?? "",
      ...snapshot.airline.divisions.map((d) => d.summary ?? ""),
      ...[PilotsPage, HandbookPage, ResourcesPage, FleetPage, HomePage, PlanPage].map((Page) => text(renderToString(<Page snapshot={snapshot} />))),
    ];
    const claims = copy.filter((c) => OWN.test(c));
    if (ownHop) {
      expect(claims.length).toBeGreaterThan(0);
    } else {
      // Once the route file gives the M600 more routes, every one of these sentences is rewritten in the same
      // commit (the site.config.json summaries too: test_preview.py checks them).
      expect(claims).toEqual([]);
    }
  });
});

describe("joining", () => {
  it("lands with what the airline is, from its own data, and the planned schedule until it reads back", () => {
    const html = renderToString(<PilotsPage snapshot={snapshot} />);
    const page = text(html);
    expect(joinTitle(snapshot)).toBe("Fly charters from Indianapolis, from the Citation Mustang to the 777F");
    expect(page).toContain(joinTitle(snapshot));
    const facts = networkFacts(snapshot);
    const lede = joinLede(snapshot);
    // No count until the schedule has read back from vAMSYS.
    expect(lede).toBe(`${FREE} The planned schedule for our new vAMSYS airline, based at two Indianapolis airports.`);
    expect(lede).not.toMatch(/Book on vAMSYS|routes from/);
    const entered: Snapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } };
    expect(joinLede(entered)).toBe(`${FREE} ${facts.aircraftTypes} aircraft types and ${facts.routes} routes across ${facts.countries} countries and territories, based at two Indianapolis airports. Book on vAMSYS, track with Pegasus.`);
    expect(joinTitle({ fleet: [] })).toBe("Fly charters from Indianapolis");
  });

  it("walks a new pilot from sign-up to the first PIREP, naming only what exists on the new airline", () => {
    const html = renderToString(<PilotsPage snapshot={snapshot} />);
    const page = text(html);
    expect(page).toContain("Create your pilot account on vAMSYS: your name, email and a password, then accept the Crossroads rules. vAMSYS gives you a CRX pilot ID.");
    expect(page).toContain("Sign in with that account instead of making a new one: vAMSYS allows one account per person");
    // No rules link while the login link is unset, and no staff-approval claim until it reads back.
    expect(html).not.toContain("/rules");
    expect(page).not.toContain("No staff approval needed");
    expect(text(renderToString(<PilotsPage snapshot={withFeatures(snapshot, { auto_approval: true })} />))).toContain("No staff approval needed.");
    expect(page).toContain("On MSFS it needs FSUIPC and its WASM module.");
    expect(page).toContain("Pegasus lists Crossroads only once you hold a booking");
    expect(page).toContain("Book before you fly");
    expect(page).toContain("use Jumpseat in Phoenix first");
    expect(page).toContain("under My vAMSYS Account → Social, Online & 3rd Party");
    expect(page).toContain(BOOKING_RULE);
    // No tour has read back yet, so the first flight is any route from KTYQ.
    expect(page).toContain("Book any route from KTYQ. If Phoenix shows you somewhere else, use Jumpseat first.");
    expect(page).not.toContain("Your first flight");
    // Retired copy that did not match vAMSYS, and claims not yet proven on the new airline.
    expect(page).not.toMatch(/Register link|username you're happy|Once staff approve|application to accepted|Staff review it|Staff review every PIREP|carries a comment|accepted automatically|Pegasus always loads the older one|60.250/);
    expect(page).toContain("Pegasus files your PIREP when you shut down, and it appears in Phoenix with its status. A comment is optional.");
    expect(page).toContain("If a PIREP shows Reply Needed, answer the staff comment in Phoenix first: until you do, you can't start another flight");
    // Where to get help, after the VATSIM answer; Discord only once it is open.
    expect(page).toContain("Where do I get help once I'm flying? Questions about a booking, a PIREP or your rank: add a comment on your PIREP in Phoenix; staff read comments when they look at the queue.");
    expect(page.indexOf("Where do I get help")).toBeGreaterThan(page.indexOf("Do I have to fly on VATSIM?"));
    expect(page).toContain("Is my name shown on this site? No. The site shows flights by callsign.");
    expect(page).toContain("Which simulators can I use? Any simulator Pegasus ACARS supports");
    expect(page).toContain("Can I fly offline? Yes. Every flight Pegasus tracks counts, online or offline.");
    expect(page).toContain(DISCLOSURE);
  });

  it("says plainly that the airline is new, with the join terms; claims no pilot numbers and implies no other pilots", () => {
    const page = text(renderToString(<PilotsPage snapshot={snapshot} />));
    expect(snapshot.airline.va_opened ?? null).toBeNull();
    const note = newAirlineNote(snapshot);
    expect(note).toBe("Crossroads is a new airline on vAMSYS and is just getting started. You could be one of the first.");
    expect(JOIN_TERMS).toBe("Free to join and fly.");
    expect(page).toContain(`A new airline ${note} ${JOIN_TERMS}`);
    // The opening month only once it is read.
    expect(openedPhrase({ airline: { ...snapshot.airline, va_opened: "2026-12" } })).toBe("Crossroads opened on vAMSYS in December 2026 and is just getting started.");
    // A head count, never; no founding promise before the Founding Pilot rank exists.
    expect(note).not.toMatch(/[0-9][0-9,]* (pilots|members)|hundreds|thousands|dozens|growing community/i);
    const home = text(renderToString(<HomePage snapshot={snapshot} />));
    expect(FIRST_PILOTS).toBe("First pilots welcome.");
    expect(home).toContain(`${FIRST_PILOTS} ${note} ${JOIN_TERMS}`);
    for (const t of [page, home, text(renderToString(<LivePage snapshot={snapshot} />)), text(renderToString(<AboutPage snapshot={snapshot} />))]) {
      expect(t).not.toMatch(/roster|very few|tiny|our pilots|Founding pilots?|November 2026|for the first 30 days|No activity requirement[.]/i);
    }
  });

  it("shows no flight from the first airline: an honest empty state instead", () => {
    const home = text(renderToString(<HomePage snapshot={{ ...snapshot, recent_flights: [] }} />));
    expect(home).toContain("Now forming The schedule");
    expect(home).toContain("Longest leg");
    expect(home).not.toMatch(/Setup test flights|setup test flight|Logbook firsts|PIREPs accepted/i);
    const live = text(renderToString(<HomePage snapshot={{ ...snapshot, source: "vamsys", recent_flights: [] }} />));
    expect(live).toContain(`Just landed Latest flights ${NO_FLIGHTS_YET}`);
    expect(NEWS.filter((n) => n.body.includes("CRX115"))).toEqual([]);
    expect(FLEET_INFO.PRM1!.blurb).not.toContain("setup test flight");
    expect(FLEET_INFO.C750!.blurb).not.toContain("setup test flight");
  });

  it("quotes the VATSIM Code of Conduct instead of paraphrasing it", () => {
    const page = text(renderToString(<PilotsPage snapshot={snapshot} />));
    expect(page).toContain("“Pilots shall monitor their flights at all times” (B3(a))");
    expect(page).toContain("“Only unaltered speech is permitted to be transmitted” (A14(d))");
    expect(page).not.toMatch(/stay at the controls|make every radio call yourself/);
  });

  it("allows a pause only offline: no pausing while connected, and stepping away follows B3(b)", () => {
    const pegasus = SOP_RULES.find((r) => r.title === "Gate to gate with Pegasus");
    const online = SOP_RULES.find((r) => r.title === "Online or offline");
    if (!pegasus || !online) throw new Error("an SOP rule is missing");
    expect(pegasus.body).toMatch(/offline flight, pause/);
    expect(pegasus.body).toMatch(/disconnect/);
    expect(pegasus.body).toContain("never pause a connected aircraft");
    expect(pegasus.body).toContain("express permission");
    expect(pegasus.body).not.toMatch(/tell ATC/);
    expect(online.body).toContain("No pausing or time acceleration while connected");
    // The airline rule pilots accept on vAMSYS (handbook and rules pages); the Pilots page quotes VATSIM instead.
    expect(online.body).toContain("Make every radio call yourself, by voice or text.");
    const page = text(renderToString(<PilotsPage snapshot={snapshot} />));
    expect(page).toContain("No pausing while connected");
    expect(page).toContain("“If it becomes necessary to leave a pilot connection unattended, the account holder should disconnect from the network. When operating under active air traffic control, a pilot may step away for a short period of time with express permission from air traffic control” (B3(b))");
    expect(page).not.toContain("Never leave a connected aircraft paused or unattended");
  });

  it("suggests a starter tour's first leg as the first flight once a tour exists, in the KTYQ jet that comes with MSFS 2024", () => {
    // A stand-in tour for the test: the real ones are listed only after they read back on the new airline.
    const tour = { name: "Starter Tour", window: "", points: 0, summary: "", legs: [["KTYQ", "KSDF"], ["KSDF", "KTYQ"]] as [string, string][], starter: true };
    expect(firstFlight(snapshot)).toBeNull();
    const first = firstFlight(snapshot, [tour]);
    if (!first) throw new Error("the stand-in tour's first leg is not on the schedule");
    expect([first.route.from, first.route.to]).toEqual(tour.legs[0]);
    const ktyq = defaultSimTypes(snapshot).filter((f) => baseFor(f.code) === "KTYQ");
    expect(ktyq.map((f) => f.code)).toEqual(["C25C"]);
    expect(first.defaults.map((f) => f.code)).toEqual(["C25C"]);
    // Markup as served, without the comments React puts between adjacent text nodes.
    const html = renderToString(<ul><FirstFlightCard first={first} snapshot={snapshot} /></ul>).replace(/<!-- -->/g, "");
    expect(html).toContain(`<a class="text-link" href="${routeHref(first.route)}"><span>Route details and SimBrief link<span class="visually-hidden">: ${routeKey(first.route)}</span>`);
    const card = text(html);
    expect(card).toContain(`No add-on needed: the ${shortName(ktyq[0]!.name)} comes with MSFS 2024 and flies this route.`);
    expect(card).toContain(`It's leg 1 of the ${tour.name} tour. Register for the tour under Events in Phoenix first`);
    expect(card).toContain(`${formatNumber(first.route.distance_nm)} nm`);
    expect(text(renderToString(<HomePage snapshot={snapshot} />))).toContain(`Start as a Cadet at KTYQ in the ${shortName(ktyq[0]!.name)}, which comes with MSFS 2024.`);
  });

  it("counts the routes of the Standard-edition types only: the CJ4, not the Longitude (Premium Deluxe/Aviator)", () => {
    const defaults = defaultSimTypes(snapshot);
    expect(defaults.map((f) => f.code)).toEqual(["C25C"]);
    expect(snapshot.airline.sim_aircraft?.C700).toBe("Cessna Citation Longitude (MSFS 2024 Premium Deluxe/Aviator)");
    const undated = snapshot.routes.filter((r) => !r.end);
    const count = undated.filter((r) => r.types.includes("C25C")).length;
    expect(count).toBeGreaterThan(0);
    expect(routesForTypes(snapshot, defaults)).toHaveLength(count);
    const page = text(renderToString(<PilotsPage snapshot={snapshot} />));
    // The planned schedule names no route count; once it reads back, the counts come from the routes with no end date.
    expect(page).toContain("Do I need add-on aircraft? Not to start. The Citation CJ4 comes with every edition of MSFS 2024. For every other type");
    expect(page).toContain("Fly what you own The Citation CJ4 comes with every edition of Microsoft Flight Simulator 2024. The Citation Longitude comes with the Premium Deluxe and Aviator editions.");
    const enteredPage = text(renderToString(<PilotsPage snapshot={{ ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" } }} />));
    expect(enteredPage).toContain(`Do I need add-on aircraft? Not to start. The Citation CJ4 comes with every edition of MSFS 2024 and flies ${count} of our ${undated.length} routes.`);
    expect(enteredPage).toContain(`Fly what you own The Citation CJ4 comes with every edition of Microsoft Flight Simulator 2024, and it flies ${count} of our ${undated.length} routes. The Citation Longitude comes with the Premium Deluxe and Aviator editions.`);
    expect(page).not.toMatch(/Longitude (comes|come) with every edition/);
    const none: Snapshot = { ...snapshot, airline: { ...snapshot.airline, sim_aircraft: {} } };
    const bare = text(renderToString(<PilotsPage snapshot={none} />));
    expect(bare).not.toContain("Do I need add-on aircraft?");
    expect(bare).not.toContain("What you get on day one");
  });

  it("opens every route from day one, as vAMSYS Ranks & Milestones says: no answer, rank note or blurb starts careers in the Mustang or holds the CJ4 back", () => {
    const pilots = text(renderToString(<PilotsPage snapshot={snapshot} />));
    expect(pilots).toContain("Do I need real-world flying experience? No. Bring your simulator and a willingness to fly by the book.");
    expect(pilots).toContain("Every route is open to every pilot.");
    // The rank notes stand in for the rank descriptions, which vAMSYS leaves empty in the snapshot.
    const blank: Snapshot = { ...snapshot, ranks: snapshot.ranks.map((r) => ({ ...r, description: null })) };
    const careers = text(renderToString(<CareersPage snapshot={blank} />));
    expect(careers).toContain("Day one. Fly any route from KTYQ in the CJ4 or any KTYQ jet, and get your first PIREPs accepted.");
    expect(careers).toContain("Comfortable with the KTYQ routine. Try the longer legs to Aspen, Scottsdale and Las Vegas.");
    expect(careers).toContain("A steady logbook. Take the Hawker or Citation X to the Caribbean and the West Coast, or cross to KIND for an E-Jet charter.");
    // The Captain note names real KTYQ routes the Hawker and Citation X fly.
    for (const cs of ["CRX189", "CRX187", "CRX193", "CRX191", "CRX123", "CRX705"]) {
      const r = snapshot.routes.find((x) => x.callsign === cs);
      expect(r?.from, cs).toBe("KTYQ");
      expect(r?.types, cs).toEqual(expect.arrayContaining(["H25B", "C750"]));
    }
    const mustang = text(renderToString(<TypePage snapshot={snapshot} code="C510" />));
    expect(mustang).toContain("Four seats, simple systems and short hops to Chicago, Nashville and Louisville: a good way to learn the KTYQ routine.");
    expect(FLEET_INFO.C510!.blurb).not.toMatch(/career/i);
    const pages = [pilots, careers, mustang, text(renderToString(<FleetPage snapshot={snapshot} />)), text(renderToString(<HomePage snapshot={snapshot} />)), text(renderToString(<HandbookPage snapshot={snapshot} />))];
    for (const page of pages) expect(page).not.toMatch(/career ladder starts|starts you in light jets|work up from there|every Crossroads career starts|Time to try the CJ4|routine on short hops in the Mustang|Step up to the Hawker|your first E-Jet/i);
  });

  it("counts hours and accepted PIREPs toward a rank only: the join flow promises no airline statistics from PIREPs", () => {
    const page = text(renderToString(<PilotsPage snapshot={snapshot} />));
    // The wording of the vAMSYS Pilot Handbook and booking pages.
    expect(page).toContain("Your hours and accepted PIREPs count toward your rank");
    expect(page).not.toMatch(/statistics on this site/i);
    // Without vAMSYS flight statistics (the schedule preview), Home says when they will appear, under the
    // network counts it shows once the schedule has read back; while it is planned, the panel is left out.
    const preview: Snapshot = { ...ENTERED, stats: { all_time: null, last_30_days: null } };
    expect(text(renderToString(<HomePage snapshot={preview} />))).toContain("Flight statistics appear once live vAMSYS data is connected.");
    expect(text(renderToString(<HomePage snapshot={{ ...preview, airline: snapshot.airline }} />))).not.toContain("Flight statistics appear");
  });

  it("names the Global 6000 nowhere while features.glex is false, and joins it to the large-cabin copy once it is true", () => {
    expect(snapshot.airline.features?.glex).toBe(false);
    expect(snapshot.fleet.map((f) => f.code)).not.toContain("GLEX");
    const everyPage = [HomePage, FleetPage, RoutesPage, DestinationsPage, ServicesPage, PlanPage, LivePage, CareersPage, HandbookPage, ResourcesPage, StatsPage, NewsPage, AboutPage, PilotsPage].map((Page) => text(renderToString(<Page snapshot={snapshot} />)));
    for (const page of everyPage) expect(page).not.toMatch(/Global 6000|GLEX|N6KCR/);
    expect(withGlex("Longitude, G650, G700", false)).toBe("Longitude, G650, G700");
    expect(withGlex("Longitude, G650, G700", true)).toBe("Longitude, G650, G700, Global 6000");
    expect(shortName("Bombardier Global 6000")).toBe("Global 6000");
    const on = withFeatures(snapshot, { glex: true });
    expect(text(renderToString(<HandbookPage snapshot={on} />))).toContain("Longitude, G650, G700, Global 6000");
    expect(text(renderToString(<ServicesPage snapshot={on} />))).toContain("Longitude, G650, G700 and Global 6000 at KIND");
  });
});

describe("no schedule count until the schedule reads back", () => {
  // A count of the schedule as digits in front of what it counts ("320 routes", "114 airports").
  const COUNT = /\b\d[\d,]* (routes?|airports?|aircraft types?|destinations?|countries|airframes?)\b/;
  // The head-description pattern of html-facts.test.ts: digits or a number word before a counted noun.
  const HEAD_COUNT =
    /\b(\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+(?:[a-z]+\s+)?(aircraft|types?|routes?|destinations?|airports?)\b/i;
  const special = (callsign: string) => ({ ...snapshot.routes[0]!, callsign, flight_number: callsign.replace("CRX", "CX"), start: "2027-02-10T00:00:00Z", end: "2027-02-16T23:59:59Z" });

  it("states no count of routes, airports, destinations, countries, types or airframes on the network, fleet, services, handbook, resources, home or 404 pages", () => {
    expect(snapshot.airline.schedule_status).toBe("planned");
    const pages: [string, string][] = [
      ["home", renderToString(<HomePage snapshot={snapshot} />)],
      ["fleet", renderToString(<FleetPage snapshot={snapshot} />)],
      ["routes", renderToString(<RoutesPage snapshot={snapshot} />)],
      ["destinations", renderToString(<DestinationsPage snapshot={snapshot} />)],
      ["services", renderToString(<ServicesPage snapshot={snapshot} />)],
      ["handbook", renderToString(<HandbookPage snapshot={snapshot} />)],
      ["resources", renderToString(<ResourcesPage snapshot={snapshot} />)],
      ["stats", renderToString(<StatsPage snapshot={snapshot} />)],
      ["404", renderToString(<NotFoundPage snapshot={snapshot} />)],
    ];
    for (const [name, html] of pages) {
      // Aircraft names can end in a number ("Boeing 757-200 routes" in a link's
      // accessible name). Remove those known names before looking for schedule totals.
      const withoutAircraftNames = snapshot.fleet.reduce((copy, type) => copy.replaceAll(type.name, "aircraft"), text(html));
      expect(withoutAircraftNames, name).not.toMatch(COUNT);
      // No figure tiles for the network or a division either.
      expect(html, name).not.toContain('class="header-facts"');
      expect(html, name).not.toContain("service__facts");
      expect(html, name).not.toContain("Routes now");
    }
    // The pattern recognises what it is there to catch, as the pages say it once the schedule reads back.
    for (const counted of ["320 routes", "114 airports", "22 aircraft types", "19 countries"]) expect(counted).toMatch(COUNT);
    expect(text(renderToString(<NotFoundPage snapshot={ENTERED} />))).toMatch(COUNT);
  });

  it("states no count in the link previews of the Stats, Destinations and airport pages", () => {
    const names = snapshot.airline.divisions.map((d) => d.name);
    const planned = [statsDescription(snapshot), destinationsDescription(snapshot)];
    for (const icao of ["KTYQ", "KTEB", "KASE"]) planned.push(destinationBlurb(airportSummary(snapshot, icao), names, (c) => c, false));
    for (const description of planned) expect(description).not.toMatch(HEAD_COUNT);
    // Once the schedule reads back, they count the routes with no end date.
    const undated = snapshot.routes.filter((r) => !r.end).length;
    expect(statsDescription(ENTERED)).toContain(`${undated} routes`);
    expect(destinationsDescription(ENTERED)).toMatch(/^All \d+ airports on the Crossroads schedule/);
    expect(text(renderToString(<AirportPage snapshot={ENTERED} icao="KTEB" />))).toMatch(/is on \d+ Crossroads routes?[.]/);
    expect(text(renderToString(<AirportPage snapshot={snapshot} icao="KTEB" />))).toContain("is on the planned Crossroads schedule.");
  });

  it("leaves dated routes out of every count once counts are public", () => {
    const dated: Snapshot = { ...ENTERED, routes: [...ENTERED.routes, special("CRX999")] };
    const undated = snapshot.routes.filter((r) => !r.end).length;
    expect(networkStats(dated).routes).toBe(undated);
    expect(text(renderToString(<StatsPage snapshot={dated} />))).toContain(`add up to more than ${undated} routes`);
    expect(text(renderToString(<NotFoundPage snapshot={dated} />))).toContain(`${undated} routes and ${snapshot.fleet.length} aircraft types are on the schedule.`);
    expect(text(renderToString(<ResourcesPage snapshot={dated} />))).toContain(`All ${undated} routes and 1 dated special with distance`);
    expect(renderToString(<ServicesPage snapshot={dated} />)).toBe(renderToString(<ServicesPage snapshot={ENTERED} />));
    expect(renderToString(<DestinationsPage snapshot={dated} />)).toBe(renderToString(<DestinationsPage snapshot={ENTERED} />));
    expect(statsDescription(dated)).toBe(statsDescription(ENTERED));
  });
});

describe("styles", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf-8");

  it("keeps selected and current states visible in forced colours (Windows high contrast)", () => {
    const start = css.indexOf("@media (forced-colors: active) {\n");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("\n}\n", start));
    for (const selector of ['.chip-button[aria-pressed="true"]', '.explorer__item[aria-pressed="true"]', ".search-results li.is-active", '.nav a[aria-current="page"]']) expect(block, selector).toContain(selector);
    expect(block).toContain("background: Highlight; color: HighlightText;");
    // Muted text inside a selected item takes the system text colour too.
    expect(block).toContain('.chip-button[aria-pressed="true"] *, .explorer__item[aria-pressed="true"] *, .search-results li.is-active * { color: inherit; }');
  });

  it("gives the map zoom buttons the 44 px touch target the other controls have", () => {
    expect(css).toContain("@media (pointer: coarse) { .live-map.leaflet-touch .leaflet-bar a { width: 44px; height: 44px; line-height: 44px; font-size: 24px; } }");
  });
});
