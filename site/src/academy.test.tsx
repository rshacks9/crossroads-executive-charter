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

});
