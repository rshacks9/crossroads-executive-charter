// Server-render the site shell before any data has loaded: catches render-time crashes in the header,
// menu and footer, and checks their link names and the search shortcut without a browser.
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));
// On its first render App reads the address; the theme toggle guards its use of storage and
// matchMedia. That address is all it needs from window on the server.
vi.stubGlobal("window", { location: { hash: "#/" } });
afterAll(() => {
  vi.unstubAllGlobals();
});

const { App, DataNotice, ENTERED_NOTICE, FALLBACK_NOTICE, NavCount, PLANNED_NOTICE, ROUTES, leavesMenu } = await import("./App");
const { PrivacyPage } = await import("./privacy");
const committed = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8"));

const shell = () => renderToString(<App />);
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

describe("site shell", () => {
  it("names the header and footer wordmark links by their visible text, then 'home'", () => {
    const links = shell().match(/<a class="wordmark"[^>]*>.*?<[/]a>/g) ?? [];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).not.toContain("aria-label");
      expect(textOf(link)).toBe("Crossroads Executive & Charter, home");
    }
  });

  it("offers Ctrl/Cmd+K for search and no single-key shortcut", () => {
    const html = shell();
    expect(html).toContain('aria-keyshortcuts="Control+K Meta+K"');
    expect(html).toContain('<kbd aria-hidden="true">Ctrl K</kbd>');
    expect(html).not.toContain("<kbd>/</kbd>");
  });

  it("closes the open menu when focus moves to an element outside it, but not on a tap that focuses nothing", () => {
    const inside = {};
    const outside = {};
    const box = { contains: (n: unknown) => n === inside };
    expect(leavesMenu(box, inside as EventTarget)).toBe(false);
    expect(leavesMenu(box, outside as EventTarget)).toBe(true);
    expect(leavesMenu(box, null)).toBe(false);
  });

  it("marks the footer column labels up as headings, so screen readers can jump between them", () => {
    const html = shell();
    for (const label of ["The airline", "Pilots", "Elsewhere"]) expect(html).toContain(`<h2 class="footer__head">${label}</h2>`);
    expect(html).not.toContain('<p class="footer__head">');
  });

  it("says the preview is the planned schedule until it reads back, and says so plainly when live data falls back", () => {
    expect(committed.source).toBe("preview");
    expect(committed.airline.schedule_status).toBe("planned");
    const planned = textOf(renderToString(<DataNotice snapshot={committed} />));
    expect(planned).toContain(`Now forming. ${PLANNED_NOTICE}`);
    const entered = { ...committed, airline: { ...committed.airline, schedule_status: "entered" } };
    expect(textOf(renderToString(<DataNotice snapshot={entered} />))).toContain(`Now forming. ${ENTERED_NOTICE}`);
    const fallback = { ...committed, unavailable: ["vamsys"] };
    const notice = textOf(renderToString(<DataNotice snapshot={fallback} />));
    expect(notice).toBe(FALLBACK_NOTICE);
    expect(notice).not.toContain("Now forming");
  });

  it("links the privacy page from the footer, not the menu, and renders it", () => {
    expect(ROUTES.some((r) => r.path === "privacy")).toBe(true);
    const html = shell();
    expect(html).toContain('<a href="#/privacy">Privacy</a>');
    expect(html).not.toContain('href="#/privacy" class=');
    expect(textOf(renderToString(<PrivacyPage />))).toContain("The site is hosted on GitHub Pages.");
  });

  it("names the Live count with hidden text, not aria-label on a plain span", () => {
    const html = renderToString(<NavCount n={2} />);
    expect(html).toContain('<span aria-hidden="true">2</span>');
    expect(html).toContain('<span class="visually-hidden">, 2 in the air</span>');
    expect(html).not.toContain("aria-label");
  });
});
