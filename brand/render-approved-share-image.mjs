// Render the outlined Tail Flash share card with the CI browser. No font downloads are required.
// Usage: node brand/render-approved-share-image.mjs <node_modules with playwright> [output.png]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [nodeModules, output] = process.argv.slice(2);
if (!nodeModules) throw new Error('A node_modules directory containing playwright is required');
const require = createRequire(path.join(path.resolve(nodeModules), 'noop.js'));
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(path.join(here, 'v2/crossroads-share-card.svg'), 'utf8');
if (!svg.includes('viewBox="0 0 1200 630"')) throw new Error('Unexpected share-card dimensions');
const destination = output ? path.resolve(output) : path.resolve(here, '../site/public/og.png');
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  const page = await browser.newPage({ viewport: {width:1200,height:630}, deviceScaleFactor:1 });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({path:destination});
} finally { await browser.close(); }
console.log('Wrote', destination);
