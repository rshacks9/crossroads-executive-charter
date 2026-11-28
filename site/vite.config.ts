import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { fillHtmlFacts, htmlFacts } from "./src/html-facts";
import { STUB_PAGES, sitemapXml, stubHtml } from "./src/stubs";

/**
 * Fills the {{placeholders}} in index.html (the title and the two descriptions) from the snapshot
 * that ships with the build, so the numbers in the page head always match the data. A snapshot that
 * is missing or is not JSON fails the build; the deploy workflow then leaves the previous site in place.
 */
function htmlFactsPlugin(): Plugin {
  let snapshotFile = "";
  return {
    name: "crossroads-html-facts",
    configResolved(config) {
      snapshotFile = path.join(config.publicDir, "data", "snapshot.json");
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        let snapshot: unknown;
        try {
          snapshot = JSON.parse(readFileSync(snapshotFile, "utf-8"));
        } catch (error) {
          throw new Error(`crossroads-html-facts: cannot read ${snapshotFile}: ${error instanceof Error ? error.message : String(error)}`);
        }
        return fillHtmlFacts(html, htmlFacts(snapshot && typeof snapshot === "object" ? snapshot : null));
      },
    },
  };
}

/**
 * After the build, writes the static page stubs (/join/, /privacy/, /handbook/: the built index.html with
 * each page's own head, see src/stubs.ts) and sitemap.xml into the output folder. Build only: the dev
 * server and the tests never run it.
 */
function stubsPlugin(): Plugin {
  let outDir = "";
  return {
    name: "crossroads-stubs",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const index = readFileSync(path.join(outDir, "index.html"), "utf-8");
      for (const page of STUB_PAGES) {
        const folder = path.join(outDir, page.path);
        mkdirSync(folder, { recursive: true });
        writeFileSync(path.join(folder, "index.html"), stubHtml(index, page));
      }
      writeFileSync(path.join(outDir, "sitemap.xml"), sitemapXml());
    },
  };
}

// Relative base so the build works on GitHub Pages project URLs and any static host.
export default defineConfig({
  base: "./",
  plugins: [react(), htmlFactsPlugin(), stubsPlugin()],
  server: { port: 5180, strictPort: true },
  preview: { port: 4180, strictPort: true },
});
