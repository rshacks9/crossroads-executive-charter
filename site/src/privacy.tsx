import { PageHeader } from "./pages";

/**
 * What the site loads and stores, and who hosts it. Facts behind it: the site is deployed to GitHub
 * Pages; the maps load OpenStreetMap tiles; the theme choice is the only thing kept in the browser
 * (localStorage, "crossroads-theme"); weather, runway and fuel data are built by the sync job. A new
 * third-party request anywhere on the site makes this page wrong and must change it too.
 */
export const PRIVACY_PARAGRAPHS: readonly string[] = [
  "This site has no accounts, no cookies, no analytics and no tracking. It remembers one thing in your browser: your light or dark theme choice, if you make one.",
  "The site is hosted on GitHub Pages. GitHub, as the host, sees your IP address when your browser loads the site, as any web host does.",
  "The maps load their tiles from OpenStreetMap's tile servers, which see your IP address like any website you visit. Weather, runway and fuel data are fetched by our build job, not by your browser.",
  "Flights are shown by callsign. Pilot names are never shown. The leaderboard shows a pilot ID (for example CRX0042) only for pilots who asked to be listed, and nothing else about them; other pilots are counted together. We remove a pilot ID on request, usually within an hour.",
  "Your pilot account, your PIREPs and your email address are held by vAMSYS, not by this site. See vAMSYS's own privacy terms for how they are handled.",
  "Crossroads Executive & Charter is a fictional virtual airline for flight simulation.",
];

export function PrivacyPage() {
  return (
    <>
      <PageHeader eyebrow="About this site" title="Privacy" />
      <section className="page page--narrow">
        {PRIVACY_PARAGRAPHS.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      </section>
    </>
  );
}
