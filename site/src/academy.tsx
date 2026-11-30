import type { ReactNode } from "react";
import { PageHeader } from "./pages";
import { ACADEMY_TYPES } from "./academy-data";
export { ACADEMY_TYPES } from "./academy-data";

export interface AcademyType {
  code: string;
  title: string;
  body: string;
}

export const FLIGHT_COACH_URL = "https://flycrossroads.com/flight-coach/";
export const FLIGHT_COACH_ZIP = "https://flycrossroads.com/downloads/flight-coach-v2-crossroads.zip";
export const FLIGHT_COACH_DISCLOSURE = "Flight Coach is a Crossroads Executive & Charter companion for Microsoft Flight Simulator 2024.";

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*.*?\*\*|`.*?`|\[[^\]]+\]\([^)]+\))/g).filter(Boolean);
  return <>{parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) return <a key={index} href={link[2]} rel="noopener">{link[1]}</a>;
    return <span key={index}>{part}</span>;
  })}</>;
}

function cells(line: string): string[] {
  return line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
}

function Markdown({ body }: { body: string }) {
  const lines = body.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim() || (index === 0 && line.startsWith("# "))) {
      index += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const text = heading[2]!;
      blocks.push(heading[1]!.length === 1 ? <h2 key={index}><Inline text={text} /></h2> : <h3 key={index}><Inline text={text} /></h3>);
      index += 1;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (index < lines.length && lines[index]!.startsWith("|")) {
        if (!/^\|[\s:|-]+\|$/.test(lines[index]!)) rows.push(cells(lines[index]!));
        index += 1;
      }
      const [head, ...bodyRows] = rows;
      blocks.push(
        <div className="table-scroll" key={index}><table><thead><tr>{head!.map((cell, i) => <th key={i}><Inline text={cell} /></th>)}</tr></thead><tbody>
          {bodyRows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}><Inline text={cell} /></td>)}</tr>)}
        </tbody></table></div>,
      );
      continue;
    }
    if (line.startsWith("- ")) {
      const items: string[] = [];
      while (index < lines.length && lines[index]!.startsWith("- ")) {
        items.push(lines[index]!.slice(2));
        index += 1;
      }
      blocks.push(<ul key={index}>{items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>);
      continue;
    }
    if (/^\d+\.\s/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s/.test(lines[index]!)) {
        items.push(lines[index]!.replace(/^\d+\.\s+/, ""));
        index += 1;
      }
      blocks.push(<ol key={index}>{items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ol>);
      continue;
    }
    blocks.push(<p key={index}><Inline text={line} /></p>);
    index += 1;
  }
  return <div className="markdown">{blocks}</div>;
}

export function AcademyIndexPage() {
  return (
    <>
      <PageHeader eyebrow="Crossroads Academy" title="Fly each type with confidence" lede="Crossroads-written normal flows, phase checklists and the optional Flight Coach companion.">
        <a className="button" href={FLIGHT_COACH_URL}>Get Flight Coach</a>
      </PageHeader>
      <section className="page page--wide">
        <div className="academy-grid">
          {ACADEMY_TYPES.map((entry) => (
            <a className="academy-card" key={entry.code} href={`#/academy/${entry.code}`}>
              <strong>{entry.title.replace(/^Crossroads Academy: /, "")}</strong>
              <span>{entry.code}</span>
            </a>
          ))}
        </div>
      </section>
    </>
  );
}

export function AcademyTypePage({ code }: { code: string }) {
  const entry = ACADEMY_TYPES.find((item) => item.code === code);
  if (!entry) return <section className="page page--narrow"><h1>Academy type not found</h1><p><a href="#/academy">Back to the academy</a></p></section>;
  return (
    <>
      <PageHeader eyebrow="Crossroads Academy" title={entry.title.replace(/^Crossroads Academy: /, "")} lede={entry.code} />
      <section className="page page--wide"><Markdown body={entry.body} /></section>
    </>
  );
}

export function FlightCoachPage() {
  return (
    <>
      <PageHeader eyebrow="Crossroads companion" title="Flight Coach" lede={FLIGHT_COACH_DISCLOSURE}>
        <a className="button" href={FLIGHT_COACH_ZIP} rel="noopener">Download the ZIP</a>
      </PageHeader>
      <section className="page page--narrow">
        <h2>What it does</h2>
        <p>A Crossroads companion with phase checklists, control highlights and supported autocomplete actions. It does not connect to vAMSYS, Pegasus or any online account, and Crossroads scoring never depends on it.</p>
        <h2>Requirements</h2>
        <ul>
          <li>Windows 11 with Python 3.12 or later.</li>
          <li>Microsoft Flight Simulator 2024, windowed or borderless.</li>
          <li>A compatible SimConnect DLL. Set <code>MSFS_SIMCONNECT_DLL</code> to its full path when it is not in the standard Xbox-app or Steam location.</li>
        </ul>
        <p>Python uses only its standard library. Keep the ZIP's folder structure intact, then run <code>pythonw coach.py</code>. Add a profile ID to force one, such as <code>pythonw coach.py phenom300</code>.</p>
        <h2>Included profiles</h2>
        <p><code>a346, a380, b390, b777f, b752, citationx, cj4, e175, e19x, hawker800xp, m600, md11, mustang, phenom300, zz_generic_jet</code></p>
        <p>The <code>input-events</code> folder includes the required M600, Phenom 300E, Citation X and Hawker 800XP files. Whole-word profile matching prevents a Crossroads livery title containing “Executive” from accidentally selecting Citation X.</p>
        <h2>Fly it safely</h2>
        <p>Monitor every action and take over whenever needed. Autocomplete refuses manual steps and any flight-control axis or thrust input while airborne. Full end-to-end runs of every included profile have not been verified; individual action verification is recorded in the profile headers where available.</p>
        <p><a href={FLIGHT_COACH_ZIP} rel="noopener">Download Flight Coach v2 for Crossroads</a></p>
      </section>
    </>
  );
}
