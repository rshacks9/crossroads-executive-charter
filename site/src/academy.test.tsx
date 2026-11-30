import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ACADEMY_TYPES, AcademyIndexPage, AcademyTypePage, FlightCoachPage } from "./academy";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));
import { parseLocation } from "./explore";
import { ROUTES } from "./App";
import { STUB_PAGES } from "./stubs";

const EXPECTED = new Set([
  "P46T", "M600", "C510", "PRM1", "LJ35", "E55P", "H25B", "C680", "C750", "C700",
  "GLF6", "GA7C", "BCS3", "A346", "A388", "E190", "B752", "A306", "MD11", "B77L",
]);

describe("public academy and Flight Coach", () => {
  it("publishes exactly the twenty eligible types with no unresolved content", () => {
    expect(new Set(ACADEMY_TYPES.map((entry) => entry.code))).toEqual(EXPECTED);
    for (const entry of ACADEMY_TYPES) {
      for (const forbidden of ["<!--", "[IF ", "{SA_", "{COACH_", "RESOLVE", "C:" + "\\", "C:" + "/", "App" + "Data"]) {
        expect(entry.body).not.toContain(forbidden);
      }
    }
  });

  it("renders the index, variant A and variant B pages with their download links", () => {
    const index = renderToString(createElement(AcademyIndexPage));
    expect(index).toContain("https://flycrossroads.com/flight-coach/");
    expect(index).toContain("Academy");
    const a388 = renderToString(createElement(AcademyTypePage, { code: "A388" }));
    expect(a388).toContain("Phase by phase with Flight Coach");
    expect(a388).toContain("https://flycrossroads.com/flight-coach/");
    const b752 = renderToString(createElement(AcademyTypePage, { code: "B752" }));
    expect(b752).toContain("Phase checklist");
    expect(b752).not.toContain("Phase by phase with Flight Coach");
  });

  it("renders the Flight Coach download page and routes", () => {
    const page = renderToString(createElement(FlightCoachPage));
    expect(page).toContain("Flight Coach is a Crossroads Executive &amp; Charter companion for Microsoft Flight Simulator 2024.");
    expect(page).toContain("https://flycrossroads.com/downloads/flight-coach-v2-crossroads.zip");
    expect(page).toContain("MSFS_SIMCONNECT_DLL");
    expect(parseLocation("#/academy/B752")).toEqual({ page: "academyType", id: "B752" });
    expect(ROUTES.some((route) => route.path === "academy")).toBe(true);
    expect(ROUTES.some((route) => route.path === "flight-coach")).toBe(true);
    expect(STUB_PAGES.some((page) => page.path === "academy")).toBe(true);
    expect(STUB_PAGES.some((page) => page.path === "flight-coach")).toBe(true);
  });

  it("keeps the four resolved type-specific procedures consistent", () => {
    const byCode = Object.fromEntries(ACADEMY_TYPES.map((entry) => [entry.code, entry.body]));
    expect(byCode.E55P).toContain("Autopilot on at 600 ft above the ground");
    expect(byCode.E55P).toContain("Autopilot on no lower than 600 ft above the ground");
    expect(byCode.E55P).not.toContain("Autopilot on at 400 ft above the ground");
    expect(byCode.PRM1).toContain("ENGINE rotary switch to START");
    expect(byCode.PRM1).toContain("about 10 % N2");
    expect(byCode.PRM1).toContain("about 12 % N2");
    expect(byCode.PRM1).not.toContain("press its START button");
    expect(byCode.B752).toContain("begin reducing toward reverse idle around 80 kt");
    expect(byCode.B752).toContain("fully stowed by 60 kt");
    expect(byCode.MD11).toContain("at 80 kt smoothly move the reverse thrust levers");
    expect(byCode.MD11).toContain("reaching forward idle by 60 kt");
  });

  it("uses verified range summaries and removes retired route restrictions", () => {
    const expected: Record<string, [number, number]> = {
      P46T: [800, 158], M600: [1100, 214], C510: [950, 190], PRM1: [1150, 227],
      LJ35: [1700, 300], E55P: [1950, 304], H25B: [2300, 308], C680: [2400, 308],
      C750: [2900, 316], C700: [3300, 322], GLF6: [6500, 374], GA7C: [7000, 374],
      BCS3: [3000, 318], A346: [7000, 374], A388: [7500, 374], E190: [1900, 304],
      B752: [3500, 332], A306: [2400, 308], MD11: [4000, 356], B77L: [4800, 364],
    };
    const retired = ["never flies to our mountain airports", "no mountain airports", "never Teterboro", "only to runways", "only onto runways", "only airliner", "own hop", "own pair", "v2 network plan"];
    expect(Object.keys(expected).sort()).toEqual([...EXPECTED].sort());
    for (const entry of ACADEMY_TYPES) {
      const [range, count] = expected[entry.code]!;
      expect(entry.body).toContain(`planning range of ${range.toLocaleString("en-US")} nm`);
      expect(entry.body).toContain(`eligible on ${count} of the 374 live routes`);
      expect(entry.body).toContain("no role, base, runway or passenger/cargo filter");
      for (const phrase of retired) expect(entry.body).not.toContain(phrase);
    }
  });

});
