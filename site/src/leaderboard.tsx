import { useState } from "react";
import type { LeaderRow, Snapshot } from "./data";
import { formatNumber, hasFeature } from "./data";
import { PageHeader } from "./pages";
import { DISCLOSURE } from "./strings";

/**
 * The public pilot leaderboard, #/leaderboard. The sync publishes it only while at least three pilots
 * besides the founder have accepted PIREPs in the last 30 days and their PIREPs outnumber his; a pilot
 * appears only by pilot ID, and only after asking to be listed. Everyone else is one "others" line. The
 * page is not in the menu, and nothing links to it while the board is closed.
 */
export const LEADERBOARD_CLOSED = "The leaderboard appears once enough pilots besides the founder are flying regularly.";

export const LEADERBOARD_CAPTION =
  "Ranked by accepted flights in the last 30 days, with hours shown. Pilots appear by pilot ID only if they asked to be listed.";

/** Flights first, then hours (or hours first with the toggle); the sync's order breaks ties. */
export function sortLeaders(rows: readonly LeaderRow[], byHours: boolean): LeaderRow[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (byHours ? b.row.hours - a.row.hours || b.row.flights - a.row.flights : b.row.flights - a.row.flights || b.row.hours - a.row.hours) || a.index - b.index)
    .map(({ row }) => row);
}

export function LeaderboardPage({ snapshot }: { snapshot: Snapshot }) {
  const [byHours, setByHours] = useState(false);
  const board = snapshot.gates?.leaderboard ? snapshot.leaderboard ?? null : null;
  if (!board) {
    return (
      <>
        <PageHeader eyebrow="Pilots" title="Leaderboard, last 30 days" />
        <section className="page page--narrow">
          <p>{LEADERBOARD_CLOSED}</p>
        </section>
      </>
    );
  }
  const rows = sortLeaders(board.rows, byHours);
  const discord = Boolean(snapshot.airline.discord_url) && hasFeature(snapshot, "discord");
  return (
    <>
      <PageHeader eyebrow="Pilots" title="Leaderboard, last 30 days" lede="The founder's flights are not ranked here." />
      <section className="page page--narrow">
        <p>
          <button type="button" className="button button--ghost" aria-pressed={byHours} onClick={() => setByHours((on) => !on)}>
            Sort by hours
          </button>
        </p>
        <div className="table-wrap">
          <table className="table">
            <caption>{LEADERBOARD_CAPTION}</caption>
            <thead>
              <tr>
                <th scope="col" className="num">Position</th>
                <th scope="col">Pilot ID</th>
                <th scope="col">Rank</th>
                <th scope="col" className="num">Flights</th>
                <th scope="col" className="num">Hours</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.pilot}>
                  <td className="num">{i + 1}</td>
                  <td><strong>{row.pilot}</strong></td>
                  <td>{row.rank ?? "—"}</td>
                  <td className="num">{formatNumber(row.flights)}</td>
                  <td className="num">{row.hours.toFixed(1)}</td>
                </tr>
              ))}
              {board.others ? (
                <tr>
                  <td colSpan={5}>{`${board.others.pilots} other pilots: ${formatNumber(board.others.flights)} flights, ${board.others.hours.toFixed(1)} h`}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="fineprint">{`Want your pilot ID shown, or removed? Ask staff${discord ? " in Discord" : ""} or in a comment on your next PIREP. Changes usually appear within an hour.`}</p>
        <p className="fineprint">{DISCLOSURE}</p>
      </section>
    </>
  );
}
