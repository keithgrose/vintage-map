import fs from 'fs';
import path from 'path';
import { reportFailure } from './lib/report.js';

// The main server often returns 502/504 when busy, so retry and then try a second public server.
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const ATTEMPTS_PER_SERVER = 2;
const RETRY_DELAY_MS = 20_000;

const query = `
  [out:json][timeout:60];
  area["name"="Greater London"]->.searchArea;
  (
    node["shop"~"vintage|antiques|charity|car_boot_sale"](area.searchArea);
  );
  out body;
  >;
  out skel qt;
`;

async function queryOverpass() {
  const errors = [];
  for (const url of OVERPASS_URLS) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_SERVER; attempt++) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query),
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'VintageMapBot/1.0'
          },
          signal: AbortSignal.timeout(90_000)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        // Overpass can time out part-way and still answer 200 with a remark and few or no results.
        if (!data.elements?.length) throw new Error(data.remark || 'empty result');
        return data;
      } catch (error) {
        errors.push(`${new URL(url).host}: ${error.message}`);
        console.warn(`Attempt ${attempt} failed for ${url}: ${error.message}`);
        if (attempt < ATTEMPTS_PER_SERVER) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }
  throw new Error(errors.join('; '));
}

async function fetchShops() {
  console.log('Fetching shops from Overpass API...');
  try {
    const data = await queryOverpass();

    // Process and normalize the data
    const shops = data.elements.filter(el => el.type === 'node' && el.tags).map(el => {
      let type = 'vintage';
      if (el.tags.shop === 'charity') type = 'charity';
      if (el.tags.shop === 'antiques') type = 'antique';

      return {
        id: `node_${el.id}`,
        name: el.tags.name || 'Unnamed Shop',
        lat: el.lat,
        lon: el.lon,
        type: type,
        address: [el.tags['addr:housenumber'], el.tags['addr:street']].filter(Boolean).join(' ') || undefined,
        hours: el.tags.opening_hours || undefined,
        url: el.tags.website || el.tags['contact:website'] || undefined,
        gmapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((el.tags.name || 'Shop') + ' London')}`
      };
    }).filter(shop => shop.name !== 'Unnamed Shop'); // Filter out ones without names

    console.log(`Found ${shops.length} shops.`);

    // Write to public folder
    const outputPath = path.join(process.cwd(), 'public', 'shops.json');
    fs.writeFileSync(outputPath, JSON.stringify(shops, null, 2));
    console.log(`Wrote shops data to ${outputPath}`);
  } catch (error) {
    reportFailure(`Shops: ${error.message}. Keeping the existing shops.json.`);
  }
}

fetchShops();
