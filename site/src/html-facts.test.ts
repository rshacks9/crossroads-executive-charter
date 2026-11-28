// The page head (title, search description, link-preview description) is filled from the snapshot when
// the site is built. These tests pin the wording rules and prove that no number in the head is typed by hand.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Snapshot } from "./data";
import {
  DEFAULT_AIRLINE_NAME,
  capital,
  countsFromSnapshot,
  escapeHtml,
  fillHtmlFacts,
  homeTitle,
  htmlFacts,
  numberWord,
  placeholders,
  siteDescription,
  socialDescription,
} from "./html-facts";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { ROUTES } = await import("./App");

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf-8");
const snapshot: Snapshot = JSON.parse(read("../public/data/snapshot.json"));
const indexHtml = read("../index.html");
const facts = htmlFacts(snapshot);

// A number, as digits or as a word, in front of something the snapshot counts ("292 routes", "Two Indianapolis bases").
const TYPED_COUNT =
  /\b(\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)[\s-]+(?:[a-z]+\s+)?(aircraft|types?|routes?|bases?|hubs?|divisions?|ranks?|destinations?|airports?|pilots?)\b/i;

describe("counts come from the snapshot", () => {
  it("counts aircraft types, routes, bases and divisions", () => {
    expect(countsFromSnapshot(snapshot)).toEqual({
      types: snapshot.fleet.length,
      // Routes with no end date: dated specials and charters never inflate the count.
      routes: snapshot.routes.filter((r) => !r.end).length,
      bases: new Set(snapshot.hubs.flatMap((h) => h.airports)).size,
      divisions: snapshot.airline.divisions.length,
    });
  });

  it("counts a base once, whichever hub lists it, and ignores what is not an airport code", () => {
    const source = { fleet: [1], routes: [1], airline: { divisions: [1] }, hubs: [{ airports: ["KIND", "KTYQ"] }, { airports: ["KIND", "", 7] }, null, { airports: null }] };
    expect(countsFromSnapshot(source as never)?.bases).toBe(2);
  });

  it("gives no counts, rather than a zero, when anything is missing", () => {
    const full = { fleet: [1], routes: [1], airline: { divisions: [1] }, hubs: [{ airports: ["KIND"] }] };
    expect(countsFromSnapshot(full)).toEqual({ types: 1, routes: 1, bases: 1, divisions: 1 });
    const broken = [null, undefined, {}, [], "text", { ...full, fleet: [] }, { ...full, routes: null }, { ...full, hubs: [] }, { ...full, hubs: [{ airports: [] }] }, { ...full, airline: null }, { ...full, airline: { divisions: [] } }];
    for (const source of broken) expect(countsFromSnapshot(source as never), JSON.stringify(source)).toBeNull();
  });
});

describe("wording", () => {
  it("writes whole numbers up to twelve as words and larger ones as digits", () => {
    expect([0, 1, 4, 12].map(numberWord)).toEqual(["zero", "one", "four", "twelve"]);
    expect([13, 310, 1250].map(numberWord)).toEqual(["13", "310", "1,250"]);
  });

  it("capitalises a number word that starts a sentence", () => {
    expect(capital(numberWord(7))).toBe("Seven");
    expect(capital(numberWord(13))).toBe("13");
    expect(capital("Two")).toBe("Two");
    expect(capital("")).toBe("");
  });

  it("describes the site with the numbers it is given", () => {
    const counts = { types: 19, routes: 310, bases: 2, divisions: 4 };
    // While registration is closed (join_url unset) the description doesn't invite pilots to join.
    expect(siteDescription(counts)).toBe(
      "A fictional flight-sim virtual airline from Indianapolis: 19 aircraft types, from the Citation Mustang to the A380 and 777F, and 310 routes. Flies on vAMSYS.",
    );
    expect(siteDescription(counts, true)).toBe(
      "A fictional flight-sim virtual airline from Indianapolis: 19 aircraft types, from the Citation Mustang to the A380 and 777F, and 310 routes. Join on vAMSYS.",
    );
    expect(siteDescription(null)).toMatch(/divisions[.] Flies on vAMSYS[.]$/);
    expect(siteDescription(null, true)).toMatch(/divisions[.] Join on vAMSYS[.]$/);
    // The build reads registration and the schedule status from the snapshot, as the pages do.
    expect(snapshot.airline.join_url).toBeNull();
    expect(snapshot.airline.schedule_status).toBe("planned");
    // A planned schedule (not yet compared with the vAMSYS route export) states no count at all.
    expect(htmlFacts(snapshot).site_description).toMatch(/divisions[.] Planned schedule[.]$/);
    expect(htmlFacts(snapshot).site_description).not.toMatch(/Flies on vAMSYS/);
    for (const text of [htmlFacts(snapshot).site_description, htmlFacts(snapshot).social_description]) expect(text).not.toMatch(TYPED_COUNT);
    const entered = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" as const } };
    expect(htmlFacts(entered).site_description).toMatch(/Flies on vAMSYS[.]$/);
    expect(htmlFacts(entered).site_description).toMatch(TYPED_COUNT);
    expect(htmlFacts(entered).social_description).toMatch(TYPED_COUNT);
    const open = { ...snapshot, airline: { ...snapshot.airline, join_url: "https://vamsys.io/register/example" } };
    expect(htmlFacts(open).site_description).toMatch(/Join on vAMSYS[.]$/);
    expect(siteDescription(counts, false, true)).toBe(siteDescription(null, false, true));
    expect(siteDescription(null, false, true)).toMatch(/divisions[.] Planned schedule[.]$/);
    expect(socialDescription(counts, true)).toBe(socialDescription(null));
    expect(socialDescription(counts)).toBe(
      "Light jets to the A380 and 777F. Two Indianapolis bases, 310 routes, four divisions and one career path. A fictional virtual airline for flight simulation on vAMSYS.",
    );
  });

  it("uses the singular for one of anything", () => {
    const one = { types: 1, routes: 1, bases: 1, divisions: 1 };
    expect(siteDescription(one)).toContain(": 1 aircraft type, from");
    expect(siteDescription(one)).toContain(", and 1 route. Flies");
    expect(socialDescription(one)).toContain("One Indianapolis base, 1 route, one division and one career path.");
  });

  it("falls back to sentences without counts", () => {
    for (const text of [siteDescription(null), socialDescription(null)]) expect(text).not.toMatch(TYPED_COUNT);
    expect(htmlFacts(null).site_description).toBe(siteDescription(null));
    expect(htmlFacts({ fleet: [] }).social_description).toBe(socialDescription(null));
  });

  it("keeps the search description within 160 characters and the link preview within 200", () => {
    const counts = countsFromSnapshot(snapshot);
    for (const text of [siteDescription(counts), siteDescription(null), siteDescription(counts, true), siteDescription(null, true), siteDescription(counts, false, true), siteDescription(null, false, true)]) expect(text.length, text).toBeLessThanOrEqual(160);
    for (const text of [socialDescription(counts), socialDescription(null), socialDescription(counts, true)]) expect(text.length, text).toBeLessThanOrEqual(200);
  });

  it("names the airline in the home title, with a default", () => {
    expect(homeTitle("Test Air")).toBe("Test Air · Virtual airline from Indianapolis");
    for (const missing of [null, undefined, "", "  "]) expect(homeTitle(missing)).toBe(`${DEFAULT_AIRLINE_NAME} · Virtual airline from Indianapolis`);
    expect(facts.site_title).toBe(homeTitle(snapshot.airline.name));
  });

  it("names only aircraft and kinds of flying the airline still has", () => {
    // The sentences name the Citation Mustang, the A380 and the 777F, and executive, charter, sports and cargo flying.
    expect(snapshot.fleet.map((f) => f.code)).toEqual(expect.arrayContaining(["C510", "A388", "B77L"]));
    const divisions = snapshot.airline.divisions.map((d) => d.name).join(" ").toLowerCase();
    for (const word of ["executive", "charter", "sports", "cargo"]) expect(divisions).toContain(word);
  });
});

describe("filling placeholders", () => {
  it("escapes values for HTML text and attributes", () => {
    expect(escapeHtml(`Example & "Jerry" <b> it's`)).toBe("Example &amp; &quot;Jerry&quot; &lt;b&gt; it&#39;s");
    expect(fillHtmlFacts('<title>{{t}}</title><meta content="{{ t }}">', { t: 'A & "B"' })).toBe(
      '<title>A &amp; &quot;B&quot;</title><meta content="A &amp; &quot;B&quot;">',
    );
  });

  it("refuses a placeholder without a value, an empty value and a fact that is not used", () => {
    expect(() => fillHtmlFacts("<p>{{missing}}</p>", {})).toThrow("{{missing}}");
    expect(() => fillHtmlFacts("<p>{{toString}}</p>", {})).toThrow("{{toString}}");
    expect(() => fillHtmlFacts("<p>{{a}}</p>", { a: "  " })).toThrow("{{a}}");
    expect(() => fillHtmlFacts("<p>{{a}}</p>", { a: "x", b: "y" })).toThrow("no placeholder for {{b}}");
  });

  it("lists placeholders in the order they appear", () => {
    expect(placeholders("{{a}} x {{ b.c-d }} {{a}} {{ }} {{no way}}")).toEqual(["a", "b.c-d", "a"]);
  });
});

describe("the real index.html", () => {
  it("has exactly the placeholders the build fills, once each", () => {
    expect(placeholders(indexHtml).sort()).toEqual(Object.keys(facts).sort());
  });

  it("builds into a head with the snapshot's numbers and no braces left", () => {
    const built = fillHtmlFacts(indexHtml, facts);
    expect(built).not.toContain("{{");
    const title = /<title>([^<]*)<\/title>/.exec(built)?.[1];
    expect(title).toBe(escapeHtml(homeTitle(snapshot.airline.name)));
    // The committed snapshot is the planned schedule, so its head states no count; once the schedule reads
    // back ("entered"), the head carries the snapshot's own numbers.
    expect(snapshot.airline.schedule_status).toBe("planned");
    const plannedDescription = /<meta name="description" content="([^"]*)"/.exec(built)?.[1] ?? "";
    expect(plannedDescription).not.toMatch(TYPED_COUNT);
    expect(/<meta property="og:description" content="([^"]*)"/.exec(built)?.[1] ?? "").not.toMatch(TYPED_COUNT);
    const enteredSnapshot = { ...snapshot, airline: { ...snapshot.airline, schedule_status: "entered" as const } };
    const enteredHead = fillHtmlFacts(indexHtml, htmlFacts(enteredSnapshot));
    const undatedCount = snapshot.routes.filter((r) => !r.end).length;
    const description = /<meta name="description" content="([^"]*)"/.exec(enteredHead)?.[1] ?? "";
    expect(description).toContain(`${snapshot.fleet.length.toLocaleString("en-US")} aircraft type`);
    expect(description).toContain(`${undatedCount.toLocaleString("en-US")} route`);
    const social = /<meta property="og:description" content="([^"]*)"/.exec(enteredHead)?.[1] ?? "";
    expect(social).toContain(`${undatedCount.toLocaleString("en-US")} route`);
    expect(social).toContain(`${numberWord(snapshot.airline.divisions.length)} division`);
  });

  it("calls the airline fictional in the link preview's title, description and image text", () => {
    const built = fillHtmlFacts(indexHtml, facts);
    for (const property of ["og:title", "og:description", "og:image:alt"]) {
      const content = new RegExp(`<meta property="${property}" content="([^"]*)"`).exec(built)?.[1] ?? "";
      expect(content, property).toMatch(/\bfictional\b/i);
    }
    expect(socialDescription(null)).toContain("A fictional virtual airline");
  });

  it("has no number typed by hand in front of something the snapshot counts", () => {
    // The pattern must recognise the kind of text it is there to catch.
    const stale = ["18 aircraft types", "292 routes", "Two Indianapolis bases", "four divisions", "Eighteen aircraft types", "Six ranks", "a six-rank career path", "110 destinations"];
    for (const text of stale) expect(text).toMatch(TYPED_COUNT);
    expect(indexHtml).not.toMatch(TYPED_COUNT);
    for (const route of ROUTES) expect(route.description, `#/${route.path}`).not.toMatch(TYPED_COUNT);
  });

  it("leaves the static 404 page alone: the build does not fill it", () => {
    const notFound = read("../public/404.html");
    expect(notFound).not.toContain("{{");
    expect(notFound).not.toMatch(TYPED_COUNT);
  });

  it("404: links from the site root, and sends a path-style page address on to its hash address", () => {
    const notFound = read("../public/404.html");
    // Served at any missing path (/fleet/C750), so a relative link would lead to another 404.
    expect(notFound).not.toMatch(/href="[.][/]/);
    for (const href of ["/", "/#/routes", "/#/fleet"]) expect(notFound).toContain(`href="${href}"`);
    expect(notFound).toContain('<meta name="robots" content="noindex" />');
    const script = /<script>([\s\S]*?)<[/]script>/.exec(notFound)?.[1] ?? "";
    const forward = (pathname: string, search = ""): string | null => {
      let target: string | null = null;
      const location = { pathname, search, replace: (url: string) => { target = url; } };
      new Function("location", script)(location);
      return target;
    };
    expect(forward("/fleet/C750")).toBe("/#/fleet/C750");
    expect(forward("/routes", "?division=Cargo")).toBe("/#/routes?division=Cargo");
    expect(forward("/airport/KASE/")).toBe("/#/airport/KASE");
    expect(forward("/wp-login.php")).toBeNull();
    expect(forward("/assets/index-abc123.js")).toBeNull();
    expect(forward("/")).toBeNull();
  });

  it("gives a square icon to home screens and the search card, and lets crawlers in", () => {
    const icon = /<link rel="apple-touch-icon" href="[.][/]([^"]+)" sizes="180x180" [/]>/.exec(indexHtml)?.[1];
    expect(icon).toBe("img/apple-touch-icon-180.png");
    expect(existsSync(new URL(`../public/${icon}`, import.meta.url))).toBe(true);
    const ld = JSON.parse(/<script type="application[/]ld[+]json">([\s\S]*?)<[/]script>/.exec(indexHtml)?.[1] ?? "{}");
    expect(ld.logo).toBe("https://flycrossroads.com/img/crossroads-icon-512.png");
    expect(existsSync(new URL("../public/img/crossroads-icon-512.png", import.meta.url))).toBe(true);
    expect(read("../public/robots.txt").split(/\r?\n/).filter(Boolean)).toEqual([
      "User-agent: *", "Allow: /", "Sitemap: https://flycrossroads.com/sitemap.xml",
    ]);
  });
});

describe("counts in page copy", () => {
  // The pages count their bases, ranks, divisions, walkthrough steps and SOP rules from the lists they
  // show (pages.test.tsx renders them with other data). This scan reads the page modules, so a count
  // typed into their copy fails here.
  const PAGE_COUNT =
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+(?:[a-z]+\s+)?(aircraft|types?|routes?|bases?|hubs?|divisions?|ranks?|destinations?|airports?|pilots?|steps?|rules|kinds)\b/i;
  // The numbers in these phrases count nothing in the data: the two routes of the logo and the
  // planner's two airports.
  const NOT_COUNTS = /two (straight )?routes meeting|[Pp]ick two (different )?airports/g;
  const copyOf = (file: string): string =>
    read(`./${file}`).replace(/[/][*][\s\S]*?[*][/]/g, " ").replace(/^\s*[/][/].*$/gm, " ").replace(NOT_COUNTS, " ");

  it("recognises the counts it is there to catch", () => {
    const typed = ["Two bases, one airline", "Two airports, real logic", "Six ranks from Cadet to Chief Pilot", "Four divisions", "Four kinds of flying, one airline", "Six steps from vAMSYS sign-up", "The six rules", "Indianapolis, two airports"];
    for (const phrase of typed) expect(phrase).toMatch(PAGE_COUNT);
    // The phrases that count nothing would match too, so they are taken out before the scan.
    expect("Pick two different airports.").toMatch(PAGE_COUNT);
    expect("Pick two different airports.".replace(NOT_COUNTS, " ")).not.toMatch(PAGE_COUNT);
  });

  it("finds none typed into the page modules", () => {
    for (const file of ["pages.tsx", "info.tsx", "explore-pages.tsx", "crew.tsx", "App.tsx"]) {
      expect(PAGE_COUNT.exec(copyOf(file))?.[0] ?? null, file).toBeNull();
    }
  });
});

describe("the link-preview card", () => {
  // The outlined share-card SVG draws site/public/og.png. Sites that show link previews keep the image
  // for days or weeks, so the card may only say things that stay true, and the data must still back them.
  const generator = (): string => read("../../brand/v2/crossroads-share-card.svg");
  // Text is outlined, with its actual content retained on each path for inspection.
  const withoutTags = (source: string): string => source.replace(/<path\b[^>]*aria-label="([^"]*)"[^>]*>/g, "$1 ").replace(/<[/]?[a-z][^>]*>/gi, " ");

  it("has no count typed on it", () => {
    // The card this one replaced had these tiles; the pattern must catch them once the tags are gone.
    expect(withoutTags("<div><b>18</b>aircraft types</div><div><b>292</b>routes</div>")).toMatch(TYPED_COUNT);
    expect(withoutTags(generator())).not.toMatch(TYPED_COUNT);
  });

  it("names only aircraft and kinds of flying the airline still has", () => {
    const card = generator();
    expect(card).toContain("LIGHT JETS TO THE A380 AND 777F");
    expect(card).toContain("EXECUTIVE · CHARTER · SPORTS · CARGO");
    expect(snapshot.fleet.map((f) => f.code)).toEqual(expect.arrayContaining(["C510", "A388", "B77L"]));
    const divisions = snapshot.airline.divisions.map((d) => d.name).join(" ").toLowerCase();
    for (const word of ["executive", "charter", "sports", "cargo"]) expect(divisions).toContain(word);
  });
});
