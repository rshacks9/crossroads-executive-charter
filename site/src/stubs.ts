// Static page stubs. A hash route such as #/join is invisible to search engines and link previews: they
// read the root page's head, so every shared link would show the home card. /join/, /privacy/ and
// /handbook/ are therefore written as copies of the built index.html with their own title, description,
// canonical address and link preview. A script at the top of each stub hands the address to the hash
// router (/#/join) without a redirect, so the stub keeps its own head. vite.config.ts writes the stubs and
// sitemap.xml after the build. Keep this module free of imports other than html-facts and strings (plain
// text, no React): the Vite config loads it.
import { DEFAULT_AIRLINE_NAME, escapeHtml } from "./html-facts";
import { FREE } from "./strings";

export const SITE_URL = "https://flycrossroads.com";

export interface StubPage {
  /** The folder under the site root, which is also the stub's address: /join/. */
  path: string;
  /** The app's hash route that the stub opens (#/join is the Fly with us page). */
  route: string;
  /** The page's label, as in the app's ROUTES. */
  label: string;
  /** The search and link-preview description, as in the app's ROUTES (at most 160 characters, no count). */
  description: string;
  /** The page's opening sentence, for the noscript summary (no count). */
  lede: string;
  /** The page's section headings, for the noscript summary. */
  headings: readonly string[];
}

/**
 * The stubs. Labels and descriptions equal the app's ROUTES entries, and each lede and heading is on the
 * page the stub opens; a test keeps them in step.
 */
export const STUB_PAGES: readonly StubPage[] = [
  {
    path: "join", route: "join", label: "Fly with us",
    description: "How to join Crossroads on vAMSYS and fly your first flight, from sign-up to accepted PIREP.",
    lede: FREE,
    headings: ["A new airline", "From sign-up to your first PIREP", "Before you register"],
  },
  {
    path: "privacy", route: "privacy", label: "Privacy",
    description: "What this site loads and stores, who hosts it, and how pilot IDs are shown.",
    lede: "This site has no accounts, no cookies, no analytics and no tracking. It remembers one thing in your browser: your light or dark theme choice, if you make one.",
    headings: [],
  },
  {
    path: "handbook", route: "handbook", label: "Handbook",
    description: "Crossroads SOPs: callsigns, flight-number blocks, fuel policy, cost index and landing rates.",
    lede: "How we fly at Crossroads. It's short on purpose: the aircraft manuals and SimBrief cover the rest.",
    headings: ["Callsigns", "Flight-number blocks", "Bases", "Fuel policy", "Cost index and cruise", "Landing-rate expectations", "Rules of the road"],
  },
  {
    path: "academy", route: "academy", label: "Academy",
    description: "Crossroads normal flows, phase checklists and the optional Flight Coach companion.",
    lede: "Crossroads-written normal flows, phase checklists and the optional Flight Coach companion.",
    headings: ["Flight Coach"],
  },
  {
    path: "flight-coach", route: "flight-coach", label: "Flight Coach",
    description: "Download the Crossroads Flight Coach companion, including profiles, input events and the release test.",
    lede: "A Crossroads companion with phase checklists, control highlights and supported autocomplete actions.",
    headings: ["What it does", "Requirements", "Included profiles", "Fly it safely"],
  },
];

/** The noscript summary of a stub: the page's label, lede and section headings, and the fictional line. */
export function noscriptSummary(page: StubPage): string {
  const headings = page.headings.length ? `<ul>${page.headings.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : "";
  return `<div style="font-family:sans-serif;padding:24px"><h1>${escapeHtml(page.label)}</h1><p>${escapeHtml(page.lede)}</p>${headings}<p>${escapeHtml(FICTIONAL)}</p></div>`;
}

const FICTIONAL =
  "Crossroads Executive & Charter is a fictional virtual airline for flight simulation. It is not a real air carrier or charter operator and is not affiliated with any real company.";

/** Replace the one match of `pattern`, or fail the build: a stub must never ship with the home page's head. */
function swap(html: string, pattern: RegExp, replacement: string, what: string): string {
  if (!pattern.test(html)) throw new Error(`crossroads-stubs: index.html has no ${what}`);
  return html.replace(pattern, () => replacement);
}

/** The stub for `page`: the built index.html with the page's own head, absolute asset addresses and the hand-over script. */
export function stubHtml(indexHtml: string, page: StubPage, airlineName: string = DEFAULT_AIRLINE_NAME): string {
  const url = `${SITE_URL}/${page.path}/`;
  const title = escapeHtml(`${page.label} · ${airlineName}`);
  const previewTitle = escapeHtml(`${page.label} · ${airlineName} · Fictional virtual airline`);
  const description = escapeHtml(page.description);
  let html = indexHtml;
  html = swap(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`, "title");
  html = swap(html, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${description}" />`, "description");
  html = swap(html, /<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}" />`, "canonical link");
  html = swap(html, /<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${previewTitle}" />`, "og:title");
  html = swap(html, /<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${description}" />`, "og:description");
  html = swap(html, /<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${url}" />`, "og:url");
  html = swap(html, /<noscript>[\s\S]*?<\/noscript>/, `<noscript>${noscriptSummary(page)}</noscript>`, "noscript block");
  // The build writes relative asset addresses (base "./"), which would break one folder down.
  html = html.replace(/(src|href)="\.\//g, '$1="/');
  // Only the route: a query on the stub address (a campaign tag, say) is not carried into the app.
  const handOver = `<script>history.replaceState(null, "", "/#/${page.route}");</script>`;
  return swap(html, /<meta charset="UTF-8"\s*\/?>/i, `<meta charset="UTF-8" />\n    ${handOver}`, "charset meta");
}

/** sitemap.xml: the home page and every stub. No lastmod: a build date would claim a change on every deploy. */
export function sitemapXml(pages: readonly StubPage[] = STUB_PAGES): string {
  const urls = [`${SITE_URL}/`, ...pages.map((page) => `${SITE_URL}/${page.path}/`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}\n</urlset>\n`;
}
