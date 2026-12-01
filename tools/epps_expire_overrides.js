/* Expire map overrides that the GIS layer has caught up with.
   Usage: node epps_expire_overrides.js data.js [url]
   Reads each tract's Mail_Status from the live GIS parcel layer (through the deployed dashboard, which holds the
   ArcGIS token), and removes every MAP_STATUS_OVERRIDES entry in data.js whose status the GIS layer already
   shows. Overrides that still differ from GIS are kept and listed. Edits data.js in place.
   Needs network access to epps-dashboard-ii.vercel.app and maps.segland.com. */
const fs = require('fs');
const { chromium } = require('playwright');
const file = process.argv[2];
const url = process.argv[3] || 'https://epps-dashboard-ii.vercel.app/';
if (!file) { console.error('usage: node epps_expire_overrides.js data.js [url]'); process.exit(2); }

const src = fs.readFileSync(file, 'utf8');
const m = src.match(/const MAP_STATUS_OVERRIDES = \{([\s\S]*?)\};/);
if (!m) { console.error('MAP_STATUS_OVERRIDES not found in ' + file); process.exit(1); }
const entryRe = /^\s*'([^']+)'\s*:\s*'([^']+)'\s*,?\s*$/;
const entries = m[1].split('\n').map(l => l.match(entryRe)).filter(Boolean).map(x => ({ tract: x[1], status: x[2] }));
if (!entries.length) { console.log('No map overrides.'); process.exit(0); }

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 });
  let gis = null;
  for (let t = 0; t < 30 && !gis; t++) {
    gis = await page.evaluate(() => {
      try {
        const o = {}; let n = 0;
        leafletParcelLayer.eachFeature(l => { const p = l.feature.properties; o[String(p[ARCGIS_TRACT_FIELD])] = p[ARCGIS_STATUS_FIELD]; n++; });
        return n ? o : null;
      } catch (e) { return null; }
    });
    if (!gis) await page.waitForTimeout(1000);
  }
  await browser.close();
  if (!gis) { console.error('GIS parcel layer did not load; overrides left unchanged.'); process.exit(1); }

  const norm = s => String(s || '').trim().toUpperCase();
  const expired = entries.filter(e => norm(gis[e.tract]) === norm(e.status));
  const kept = entries.filter(e => !expired.includes(e));
  for (const e of kept) console.log(`kept    ${e.tract}: override ${e.status}, GIS ${gis[e.tract] ?? '(tract not in GIS layer)'}`);
  if (!expired.length) { console.log('No overrides expired.'); return; }

  const gone = new Set(expired.map(e => e.tract));
  const body = m[1].split('\n').filter(l => { const x = l.match(entryRe); return !(x && gone.has(x[1])); }).join('\n');
  fs.writeFileSync(file, src.replace(m[0], `const MAP_STATUS_OVERRIDES = {${body}};`));
  for (const e of expired) console.log(`expired ${e.tract}: GIS now shows ${e.status}`);
})();
