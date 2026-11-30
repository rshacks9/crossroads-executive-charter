import { useCallback, useEffect, useRef, useState } from "react";
import { type Snapshot, isStale, keepSnapshot, loadSnapshot, relativeAge, schedulePlanned } from "./data";
import { Ago, useMinute } from "./clock";
import { CREW_DESCRIPTION, CrewPage } from "./crew";
import { AboutPage, CareersPage, HandbookPage, NewsPage, ServicesPage } from "./info";
import { DISCORD_LABEL, FleetPage, HomePage, LivePage, PilotsPage, RoutesPage } from "./pages";
import { AirportPage, DestinationsPage, NotFoundPage, PlanPage, ResourcesPage, RoutePage, SearchDialog, StatsPage, TypePage } from "./explore-pages";
import { PrivacyPage } from "./privacy";
import { LeaderboardPage } from "./leaderboard";
import { AcademyIndexPage, AcademyTypePage, FlightCoachPage } from "./academy";
import type { Location } from "./explore";
import { SEARCH_EVENT, findRoute, isSearchShortcut, parseLocation, setMeta } from "./explore";
import { DEFAULT_AIRLINE_NAME, countsFromSnapshot, homeTitle, siteDescription } from "./html-facts";
import type { Theme } from "./theme";
import { themeColor, themeOverride } from "./theme";

export const ROUTES = [
  { path: "", label: "Home", nav: false, description: "" },
  { path: "fleet", label: "Fleet", nav: true, description: "The whole Crossroads fleet, from the Citation Mustang to the A380 and 777F: planning range, seats, base and the simulator model for every type." },
  { path: "academy", label: "Academy", nav: true, description: "Crossroads normal flows, phase checklists and the optional Flight Coach companion." },
  { path: "flight-coach", label: "Flight Coach", nav: false, description: "Download the Crossroads Flight Coach companion, including profiles, input events and the release test." },
  { path: "routes", label: "Network", nav: true, description: "Interactive route explorer: choose an airport to see its routes as great circles, with distance, block time and the aircraft that fly them." },
  { path: "destinations", label: "Destinations", nav: true, description: "Every airport on the Crossroads schedule." },
  { path: "services", label: "Services", nav: true, description: "Executive, Executive Charter, Group & Sports Charter and Cargo Charter divisions, with sample itineraries on real Crossroads routes." },
  { path: "plan", label: "Plan a charter", nav: true, description: "Flight-sim charter planning tool." },
  { path: "live", label: "Live", nav: true, description: "Crossroads flights in progress on the map." },
  { path: "careers", label: "Careers", nav: false, description: "The rank ladder from Cadet to Chief Pilot, earned with hours and accepted PIREPs." },
  { path: "handbook", label: "Handbook", nav: false, description: "Crossroads SOPs: callsigns, flight-number blocks, fuel policy, cost index and landing rates." },
  { path: "resources", label: "Resources", nav: true, description: "Pilot downloads and links." },
  { path: "stats", label: "Stats", nav: false, description: "Network statistics." },
  { path: "crew", label: "Crew Tools", nav: true, description: CREW_DESCRIPTION },
  { path: "news", label: "News", nav: true, description: "Launch news, fleet and network changes and standing NOTAMs." },
  { path: "about", label: "About", nav: false, description: "Crossroads Executive & Charter, a fictional virtual airline built at the Crossroads of America, Indianapolis." },
  { path: "privacy", label: "Privacy", nav: false, description: "What this site loads and stores, who hosts it, and how pilot IDs are shown." },
  { path: "leaderboard", label: "Leaderboard", nav: false, description: "Accepted flights over the last month by pilots who asked to be listed, shown by pilot ID only." },
  { path: "pilots", label: "Fly with us", nav: true, description: "How to join Crossroads on vAMSYS and fly your first flight, from sign-up to accepted PIREP." },
] as const;

export const DISCLAIMER =
  "Crossroads Executive & Charter is a fictional virtual airline for flight simulation. It is not a real air carrier or charter operator and is not affiliated with any real company.";

export function Mark({ className = "wordmark__mark" }: { className?: string }) {
  // The small Tail Flash drawing keeps the slot and gem legible at the masthead's 34 px size.
  return (
    <img className={className} src="brand/crossroads-mark.svg" width={34} height={34} alt="" aria-hidden="true" />
  );
}

export type RoutePath = (typeof ROUTES)[number]["path"];

function currentLocation(): Location {
  return parseLocation(window.location.hash);
}

/** The nav item a location belongs to, for aria-current. */
function navSection(loc: Location): string {
  if (loc.page === "airport") return "destinations";
  if (loc.page === "type") return "fleet";
  if (loc.page === "academyType") return "academy";
  if (loc.page === "route") return "routes";
  return loc.page;
}

const sameLocation = (a: Location, b: Location) => JSON.stringify(a) === JSON.stringify(b);

function storedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem("crossroads-theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

const DARK_SCHEME = "(prefers-color-scheme: dark)";

function systemTheme(): Theme {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_SCHEME).matches ? "dark" : "light";
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => storedTheme() ?? systemTheme());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // The browser toolbar follows: a stored choice pins both theme-color tags to its colour, otherwise
    // each tag keeps the colour of its own colour scheme (index.html).
    const stored = storedTheme();
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
      meta.content = themeColor(stored, meta.media);
    });
  }, [theme]);
  // With no stored choice the site follows the system setting, also when it changes during a visit.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const scheme = window.matchMedia(DARK_SCHEME);
    const follow = (e: MediaQueryListEvent) => {
      if (storedTheme() === null) setTheme(e.matches ? "dark" : "light");
    };
    scheme.addEventListener("change", follow);
    return () => scheme.removeEventListener("change", follow);
  }, []);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={() => {
        setTheme(next);
        try {
          // Store only a real override: switching to the system's own theme follows the system again.
          const override = themeOverride(next, systemTheme());
          if (override) window.localStorage.setItem("crossroads-theme", override);
          else window.localStorage.removeItem("crossroads-theme");
        } catch {
          /* private mode: the choice lasts for this visit only */
        }
      }}
    >
      {theme === "dark" ? (
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" /><g stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="1.5" x2="12" y2="4" /><line x1="12" y1="20" x2="12" y2="22.5" /><line x1="1.5" y1="12" x2="4" y2="12" /><line x1="20" y1="12" x2="22.5" y2="12" /><line x1="4.6" y1="4.6" x2="6.3" y2="6.3" /><line x1="17.7" y1="17.7" x2="19.4" y2="19.4" /><line x1="4.6" y1="19.4" x2="6.3" y2="17.7" /><line x1="17.7" y1="6.3" x2="19.4" y2="4.6" /></g></svg>
      ) : (
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" fill="currentColor" /></svg>
      )}
    </button>
  );
}

/**
 * The site footer. The Elsewhere links appear only for what site.config.json sets: the vAMSYS sign-up
 * page while registration is open, the pilot login, the Discord once discord_url is set and features.discord is on, and a contact.
 */
export function Footer({ snapshot }: { snapshot: Snapshot | null }) {
  const airline = snapshot?.airline;
  return (
    <footer className="footer">
      <div className="footer__inner">
        <div className="footer__brand">
          <a className="wordmark" href="#/">
            <Mark />
            <span className="wordmark__text">
              <strong>Crossroads</strong>{" "}
              <small>Executive &amp; Charter</small>
            </span>
            <span className="visually-hidden">, home</span>
          </a>
          <p>Executive and charter flying from the Crossroads of America. Indianapolis Executive (KTYQ) and Indianapolis International (KIND).</p>
        </div>
        <nav className="footer__cols" aria-label="Footer">
          <div>
            <h2 className="footer__head">The airline</h2>
            <ul>
              <li><a href="#/fleet">Fleet</a></li>
              <li><a href="#/routes">Route network</a></li>
              <li><a href="#/destinations">Destinations</a></li>
              <li><a href="#/stats">Network stats</a></li>
              <li><a href="#/plan">Plan a charter</a></li>
              <li><a href="#/services">Divisions &amp; services</a></li>
              <li><a href="#/about">About</a></li>
              <li><a href="#/news">News &amp; NOTAMs</a></li>
              <li><a href="#/privacy">Privacy</a></li>
            </ul>
          </div>
          <div>
            <h2 className="footer__head">Pilots</h2>
            <ul>
              <li><a href="#/pilots">How to join</a></li>
              <li><a href="#/careers">Career &amp; ranks</a></li>
              <li><a href="#/handbook">Handbook &amp; SOPs</a></li>
              <li><a href="#/resources">Pilot resources</a></li>
              <li><a href="#/crew">Crew Tools</a></li>
              <li><a href="#/live">Live flights</a></li>
            </ul>
          </div>
          <div>
            <h2 className="footer__head">Elsewhere</h2>
            <ul>
              {/* Only while registration is open (pages.tsx registrationOpen). */}
              {airline?.join_url ? <li><a href={airline.join_url} rel="noopener">Register on vAMSYS</a></li> : null}
              {airline?.pilot_login_url ? <li><a href={airline.pilot_login_url} rel="noopener">Pilot login (vAMSYS)</a></li> : null}
              {airline?.discord_url && airline.features?.discord === true ? <li><a href={airline.discord_url} rel="noopener">{DISCORD_LABEL}</a></li> : null}
              {airline?.contact_email ? <li><a href={`mailto:${airline.contact_email}`}>Contact</a></li> : null}
            </ul>
          </div>
        </nav>
        <p className="footer__disclaimer">{DISCLAIMER}</p>
        <p className="footer__meta">
          {snapshot ? (
            <>
              {/* The preview is the published schedule: the plan for the new airline until it has been compared with
                  vAMSYS, then a copy of it. Its build time is when the weather was last refreshed. */}
              {snapshot.source === "preview" ? `${schedulePlanned(snapshot) ? "Planned schedule" : "Schedule copied from vAMSYS"} · weather refreshed` : `${snapshot.source === "vamsys" ? "Live data from vAMSYS" : "Sample data only"} · updated`}{" "}
              <time dateTime={snapshot.generated_at}><Ago iso={snapshot.generated_at} /></time> ·{" "}
            </>
          ) : null}
          Map data © OpenStreetMap contributors · Weather from aviationweather.gov · For flight simulation only, never for real-world navigation.
        </p>
      </div>
    </footer>
  );
}

/**
 * True when focus moves to an element outside the masthead (Tab or Shift+Tab out of the open menu),
 * which closes the menu so focus is never hidden behind it. A tap on empty space moves focus nowhere
 * (no related target) and keeps the menu open.
 */
export function leavesMenu(container: Pick<Node, "contains">, next: EventTarget | null): boolean {
  return next !== null && !container.contains(next as Node);
}

/**
 * The number of flights in the air on the "Live" menu item. Hidden text names it ("Live, 2 in the
 * air"): aria-label is not allowed on a plain span, and screen readers handle it unevenly.
 */
export function NavCount({ n }: { n: number }) {
  return (
    <span className="nav__count">
      <span aria-hidden="true">{n}</span>
      <span className="visually-hidden">{`, ${n} in the air`}</span>
    </span>
  );
}

/** The fallback banner: live data was connected but could not be refreshed, so the published schedule is shown. */
export const FALLBACK_NOTICE =
  "Live vAMSYS data could not be refreshed. Showing the published schedule; live tracking and statistics return with the next successful sync.";
/** The preview banner while the schedule is still the plan for the new airline (not yet compared with vAMSYS). */
export const PLANNED_NOTICE =
  "This is the planned schedule for our new vAMSYS airline. Live tracking and statistics switch on once the vAMSYS data connection is enabled.";
/** The preview banner once the schedule matches what vAMSYS holds. */
export const ENTERED_NOTICE =
  "Fleet and schedule are published. Live tracking and statistics switch on once the vAMSYS data connection is enabled.";

/** The banner under the masthead: sample or preview data, a live-sync fallback, or a stale snapshot (checked once a minute). */
export function DataNotice({ snapshot }: { snapshot: Snapshot | null }) {
  useMinute();
  if (snapshot?.source === "sample") {
    return (
      <div className="notice notice--sample" role="status">
        Showing fictional sample data. Live vAMSYS data appears once the sync job has credentials.
      </div>
    );
  }
  if (snapshot?.source === "preview" && snapshot.unavailable.includes("vamsys")) {
    return <div className="notice notice--preview" role="status">{FALLBACK_NOTICE}</div>;
  }
  if (snapshot?.source === "preview") {
    return (
      <div className="notice notice--preview" role="status">
        <strong>Now forming.</strong> {schedulePlanned(snapshot) ? PLANNED_NOTICE : ENTERED_NOTICE}
      </div>
    );
  }
  if (snapshot && isStale(snapshot)) {
    return (
      <div className="notice notice--stale" role="status">
        Flight data last refreshed {relativeAge(snapshot.generated_at)}. Live positions may be out of date.
      </div>
    );
  }
  return null;
}

/** The page shown when the snapshot cannot be loaded: plain words, with the technical reason folded away. */
export function DataError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <section className="page page--narrow">
      <h1 className="page-title">Flight data is unavailable</h1>
      <p className="lede">We couldn't load the latest airline data. Please try again shortly.</p>
      <button type="button" className="button" onClick={onRetry}>Try again</button>
      <details className="error-detail">
        <summary>Technical detail</summary>
        <p className="muted">{error}</p>
      </details>
    </section>
  );
}

const REFRESH_MS = 60_000;

export function App() {
  const [loc, setLoc] = useState<Location>(currentLocation);
  const path = navSection(loc);
  const [searchOpen, setSearchOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const masthead = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await loadSnapshot();
      // The same build again keeps the object already shown, so nothing re-renders and the maps keep their tooltips.
      setSnapshot((prev) => keepSnapshot(prev, next));
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "could not load data");
    }
  }, []);

  useEffect(() => {
    void refresh();
    // No polling while the tab is in the background; catch up as soon as it is shown again.
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, REFRESH_MS);
    const onVisibility = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    const onHash = () => {
      const next = currentLocation();
      setLoc((prev) => {
        if (sameLocation(prev, next)) return prev;
        window.scrollTo({ top: 0 });
        // Move focus to the new page for keyboard and screen-reader users.
        window.setTimeout(() => document.getElementById("main")?.focus({ preventScroll: true }), 0);
        return next;
      });
      setMenuOpen(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Detail pages, the 404, the tool pages and Crew Tools (which names the chosen flight) set their own
  // title and description. React runs a page's effects before this one, so this one must skip them.
  useEffect(() => {
    const route = ROUTES.find((r) => r.path === loc.page);
    if (!route || ["crew", "destinations", "plan", "resources", "stats"].includes(loc.page)) return;
    const name = snapshot?.airline.name ?? DEFAULT_AIRLINE_NAME;
    setMeta(
      route.path ? `${route.label} · ${name}` : homeTitle(name),
      route.description || siteDescription(countsFromSnapshot(snapshot), Boolean(snapshot?.airline.join_url), snapshot ? schedulePlanned(snapshot) : false),
    );
  }, [loc, snapshot]);

  // Ctrl/Cmd+K opens search, from a field too; there is no single-key shortcut (WCAG 2.1.4). Escape
  // closes the menu and returns focus to the Menu button; while the search dialog is open, Escape is
  // the dialog's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menuOpen && !searchOpen) {
        setMenuOpen(false);
        menuButton.current?.focus();
        return;
      }
      if (isSearchShortcut(e)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, searchOpen]);

  // The 404 page's "Search the site" button opens search with an event (explore.ts SEARCH_EVENT).
  useEffect(() => {
    const openSearch = () => setSearchOpen(true);
    window.addEventListener(SEARCH_EVENT, openSearch);
    return () => window.removeEventListener(SEARCH_EVENT, openSearch);
  }, []);

  // Publish the masthead's height as --header-h on <html> for sticky offsets and scroll padding
  // (styles.css --sticky-top). Measured only while the menu is closed: an open menu must not move
  // sticky things.
  useEffect(() => {
    const el = masthead.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (el.classList.contains("masthead--open")) return;
      document.documentElement.style.setProperty("--header-h", `${el.offsetHeight}px`);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Every page but Home, in ROUTES order so "Fly with us" stays last. Pages without a place in the
  // desktop bar (nav: false) are listed in the menu only: .nav__extra is hidden from 1361 px.
  // The privacy page is linked from the footer and the join page, not the menu; the leaderboard only from
  // the pages that show it once it is open.
  const navRoutes = ROUTES.filter((r) => r.path && r.path !== "privacy" && r.path !== "leaderboard");

  return (
    <div className="shell">
      {/* The hash router would read "#main" as a page and show the 404, so the link moves focus itself. */}
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      {/* Focus that leaves the open menu (Tab past its last link, or Shift+Tab out) closes it: the menu
          covers the page, so a focused link behind it would be hidden. Focus stays where it went. */}
      <header
        ref={masthead}
        className={"masthead" + (menuOpen ? " masthead--open" : "")}
        onBlur={(e) => { if (menuOpen && leavesMenu(e.currentTarget, e.relatedTarget)) setMenuOpen(false); }}
      >
        <div className="masthead__inner">
          {/* Named by its visible text, with "home" for screen readers ("Crossroads Executive & Charter, home"). */}
          <a className="wordmark" href="#/">
            <Mark />
            <span className="wordmark__text">
              <strong>Crossroads</strong>{" "}
              <small>Executive &amp; Charter</small>
            </span>
            <span className="visually-hidden">, home</span>
          </a>
          <div className="masthead__tools">
            <button type="button" className="search-button" onClick={() => setSearchOpen(true)} aria-label="Search routes, airports and aircraft" aria-keyshortcuts="Control+K Meta+K" disabled={!snapshot}>
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" /><line x1="15.5" y1="15.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
              <span className="search-button__label">Search</span>
              {/* aria-hidden: the shortcut is announced through aria-keyshortcuts, and the hint stays out
                  of the visible text that the button's name has to contain. */}
              <kbd aria-hidden="true">Ctrl K</kbd>
            </button>
            <ThemeToggle />
            <button
              ref={menuButton}
              type="button"
              className="menu-button"
              aria-expanded={menuOpen}
              aria-controls="primary-nav"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? "Close" : "Menu"}
            </button>
          </div>
          <nav id="primary-nav" className={`nav ${menuOpen ? "nav--open" : ""}`} aria-label="Primary">
            {navRoutes.map((route) => (
              <a
                key={route.path}
                href={`#/${route.path}`}
                className={route.path === "pilots" ? "nav__cta" : route.nav ? undefined : "nav__extra"}
                aria-current={route.path === path ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {route.label}
                {route.path === "live" && snapshot && snapshot.live.length > 0 ? <NavCount n={snapshot.live.length} /> : null}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <DataNotice snapshot={snapshot} />

      <main id="main" tabIndex={-1}>
        {error && !snapshot ? (
          <DataError error={error} onRetry={() => void refresh()} />
        ) : !snapshot ? (
          <section className="page page--narrow" aria-busy="true">
            <p className="lede">Loading the board…</p>
          </section>
        ) : loc.page === "notfound" ? (
          <NotFoundPage snapshot={snapshot} />
        ) : loc.page === "airport" ? (
          <AirportPage key={loc.id} snapshot={snapshot} icao={loc.id} />
        ) : loc.page === "type" ? (
          <TypePage key={loc.id} snapshot={snapshot} code={loc.id} />
        ) : loc.page === "academyType" ? (
          <AcademyTypePage key={loc.id} code={loc.id} />
        ) : loc.page === "route" ? (
          <RoutePage key={loc.id} snapshot={snapshot} route={findRoute(snapshot, loc.id)} />
        ) : path === "academy" ? (
          <AcademyIndexPage />
        ) : path === "flight-coach" ? (
          <FlightCoachPage />
        ) : path === "destinations" ? (
          <DestinationsPage snapshot={snapshot} />
        ) : path === "plan" ? (
          <PlanPage snapshot={snapshot} />
        ) : path === "resources" ? (
          <ResourcesPage snapshot={snapshot} />
        ) : path === "stats" ? (
          <StatsPage snapshot={snapshot} />
        ) : path === "live" ? (
          <LivePage snapshot={snapshot} />
        ) : path === "fleet" ? (
          <FleetPage snapshot={snapshot} />
        ) : path === "routes" ? (
          <RoutesPage snapshot={snapshot} />
        ) : path === "services" ? (
          <ServicesPage snapshot={snapshot} />
        ) : path === "careers" ? (
          <CareersPage snapshot={snapshot} />
        ) : path === "handbook" ? (
          <HandbookPage snapshot={snapshot} />
        ) : path === "about" ? (
          <AboutPage snapshot={snapshot} />
        ) : path === "news" ? (
          <NewsPage snapshot={snapshot} />
        ) : path === "pilots" ? (
          <PilotsPage snapshot={snapshot} />
        ) : path === "privacy" ? (
          <PrivacyPage />
        ) : path === "leaderboard" ? (
          <LeaderboardPage snapshot={snapshot} />
        ) : path === "crew" ? (
          <CrewPage snapshot={snapshot} />
        ) : (
          <HomePage snapshot={snapshot} />
        )}
      </main>
      {snapshot ? <SearchDialog snapshot={snapshot} open={searchOpen} onClose={() => setSearchOpen(false)} /> : null}

      <Footer snapshot={snapshot} />
    </div>
  );
}
