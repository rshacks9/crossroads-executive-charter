// The static page stubs (/join/, /privacy/, /handbook/) built from index.html as the build fills it.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Snapshot } from "./data";
import { fillHtmlFacts, htmlFacts } from "./html-facts";
import { FREE } from "./strings";
import { SITE_URL, STUB_PAGES, sitemapXml, stubHtml } from "./stubs";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

const { ROUTES } = await import("./App");
const { PilotsPage } = await import("./pages");
const { HandbookPage } = await import("./info");
const { PRIVACY_PARAGRAPHS, PrivacyPage } = await import("./privacy");
const { AcademyIndexPage, FlightCoachPage } = await import("./academy");

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf-8");
const snapshot: Snapshot = JSON.parse(read("../public/data/snapshot.json"));
// index.html as the build writes it: facts filled in, and relative asset addresses (Vite base "./").
const built = fillHtmlFacts(read("../index.html"), htmlFacts(snapshot)).replace(
  '<script type="module" src="/src/main.tsx"></script>',
  '<script type="module" crossorigin src="./assets/index-test.js"></script><link rel="stylesheet" crossorigin href="./assets/index-test.css">',
);
const head = (html: string, pattern: RegExp): string => pattern.exec(html)?.[1] ?? "";

describe("static page stubs", () => {
  it("give each page its own title, description, canonical address and link preview", () => {
    for (const page of STUB_PAGES) {
      const html = stubHtml(built, page);
      const url = `${SITE_URL}/${page.path}/`;
      // The app's own route entry for the page (#/join opens Fly with us), so the head does not change once it loads.
      const route = ROUTES.find((r) => r.path === (page.route === "join" ? "pilots" : page.route));
      expect(route?.label).toBe(page.label);
      expect(route?.description).toBe(page.description);
      expect(head(html, /<title>([^<]*)<\/title>/)).toBe(`${page.label} · Crossroads Executive &amp; Charter`);
      expect(head(html, /<meta name="description" content="([^"]*)"/)).toBe(page.description);
      expect(page.description.length).toBeLessThanOrEqual(160);
      expect(head(html, /<link rel="canonical" href="([^"]*)"/)).toBe(url);
      expect(head(html, /<meta property="og:url" content="([^"]*)"/)).toBe(url);
      expect(head(html, /<meta property="og:title" content="([^"]*)"/)).toMatch(/Fictional virtual airline$/);
      expect(head(html, /<meta property="og:description" content="([^"]*)"/)).toBe(page.description);
      expect(head(html, /<noscript>([\s\S]*?)<\/noscript>/)).toContain("fictional virtual airline for flight simulation");
    }
  });

  it("summarise the page without JavaScript: its lede and section headings, as the app shows them", () => {
    // React writes an apostrophe as &#x27;, escapeHtml as &#39;.
    const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
    const pages: Record<string, string> = {
      join: text(renderToString(createElement(PilotsPage, { snapshot }))),
      privacy: text(renderToString(createElement(PrivacyPage))),
      handbook: text(renderToString(createElement(HandbookPage, { snapshot }))),
      academy: text(renderToString(createElement(AcademyIndexPage))),
      "flight-coach": text(renderToString(createElement(FlightCoachPage))),
    };
    expect(STUB_PAGES.find((p) => p.path === "join")?.lede).toBe(FREE);
    expect(STUB_PAGES.find((p) => p.path === "privacy")?.lede).toBe(PRIVACY_PARAGRAPHS[0]);
    for (const page of STUB_PAGES) {
      const noscript = text(head(stubHtml(built, page), /<noscript>([\s\S]*?)<\/noscript>/));
      const app = pages[page.path] ?? "";
      expect(app, page.path).not.toBe("");
      for (const part of [page.lede, ...page.headings]) {
        expect(noscript, page.path).toContain(part);
        expect(app, `${page.path}: ${part}`).toContain(part);
      }
      expect(page.lede).not.toMatch(/\d/);
    }
  });

  it("hand the address to the hash router before anything else loads, with absolute asset addresses", () => {
    const html = stubHtml(built, STUB_PAGES[0]!);
    const handOver = html.indexOf('history.replaceState(null, "", "/#/join"');
    expect(handOver).toBeGreaterThan(-1);
    // The route only: no query string is carried into the app.
    expect(html).toContain('history.replaceState(null, "", "/#/join");');
    expect(html).not.toContain("location.search");
    expect(handOver).toBeLessThan(html.indexOf("localStorage"));
    expect(handOver).toBeLessThan(html.indexOf("/assets/index-test.js"));
    expect(html).not.toMatch(/(src|href)="\.\//);
    expect(html).toContain('src="/assets/index-test.js"');
    expect(html).toContain('href="/favicon.svg"');
  });

  it("carry no placeholder, machine path or count", () => {
    for (const page of STUB_PAGES) {
      const html = stubHtml(built, page);
      // Built from parts, so the repository's own hygiene scan never finds the tokens in this file.
      for (const bad of ["{" + "{", "{" + "SLUG}", "{" + "FLEET:", "C" + ":", "Users" + "/"]) expect(html).not.toContain(bad);
      expect(page.description).not.toMatch(/\d/);
    }
  });

  it("fail the build rather than ship the home page's head", () => {
    expect(() => stubHtml("<html><head></head><body></body></html>", STUB_PAGES[0]!)).toThrow("crossroads-stubs");
  });

  it("are listed in sitemap.xml with the home page, without a build date", () => {
    const xml = sitemapXml();
    expect(xml).toContain(`<loc>${SITE_URL}/</loc>`);
    for (const page of STUB_PAGES) expect(xml).toContain(`<loc>${SITE_URL}/${page.path}/</loc>`);
    expect(xml).not.toContain("lastmod");
    expect(read("../public/robots.txt")).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });
});
