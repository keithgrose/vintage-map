import fs from 'fs';
import path from 'path';
import * as dotenv from 'dotenv';
import { sources } from './lib/fairSources.js';
import { buildFairs, finalise, keepUpcoming, londonToday } from './lib/buildFairs.js';
import { reportFailure } from './lib/report.js';

// Load environment variables for local runs
dotenv.config({ path: path.join(process.cwd(), '.env') });

const { FIRECRAWL_API_KEY } = process.env;
const OUTPUT_PATH = path.join(process.cwd(), 'public', 'fairs.json');

async function scrape(url) {
  const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
    method: 'POST',
    headers: { Authorization: `Bearer ${FIRECRAWL_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, formats: ['markdown'], maxAge: 0 }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`Firecrawl returned ${response.status} ${response.statusText}`);

  const { success, data, error } = await response.json();
  if (!success) throw new Error(`Firecrawl error: ${error ?? 'unknown'}`);
  // Firecrawl reports success even when the page itself is a 404.
  const status = data.metadata?.statusCode;
  if (status >= 400) throw new Error(`page returned ${status}`);
  return data.markdown ?? '';
}

async function locate(postcode) {
  const response = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode)}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`postcode lookup returned ${response.status}`);
  const { result } = await response.json();
  return { lat: result.latitude, lng: result.longitude, region: result.region };
}

async function readSource(source, today, places) {
  const listings = source.parse(await scrape(source.url), today);
  if (listings.length === 0) throw new Error('no listings found, so the page layout has probably changed');

  const usable = listings.filter((l) => l.dates.length > 0 && l.postcode);
  for (const l of listings) {
    if (!usable.includes(l)) console.warn(`  Skipped "${l.name}": no readable date or postcode`);
  }
  if (usable.length === 0) throw new Error('listings found, but none had a readable date and postcode');

  const upcoming = usable.filter((l) => l.dates.some((d) => d >= today));
  for (const { postcode } of upcoming) {
    if (!places.has(postcode)) places.set(postcode, await locate(postcode));
    if (!places.get(postcode)) console.warn(`  Unknown postcode ${postcode}`);
  }
  return buildFairs(source.id, usable, places, today);
}

async function main() {
  if (!FIRECRAWL_API_KEY) {
    reportFailure('Fairs: FIRECRAWL_API_KEY is not set. Keeping the existing fairs.json.');
    return;
  }

  const today = londonToday();
  const previous = fs.existsSync(OUTPUT_PATH) ? JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')) : [];
  const places = new Map();
  const fairs = [];

  for (const source of sources) {
    try {
      const found = await readSource(source, today, places);
      console.log(`${source.id}: ${found.length} upcoming London fairs`);
      fairs.push(...found);
    } catch (error) {
      const kept = keepUpcoming(previous, source.id, today);
      reportFailure(`Fairs: ${source.id} (${source.url}): ${error.message}. Kept ${kept.length} saved fairs.`);
      fairs.push(...kept);
    }
  }

  const output = finalise(fairs);
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  console.log(`Wrote ${output.length} fairs to ${OUTPUT_PATH}`);
}

await main();
