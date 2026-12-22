const NUDGE_DEGREES = 0.0002; // about 20m, so pins at the same venue don't hide each other

export function londonToday(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
}

function describeDates(dates) {
  const [first] = dates;
  const label = new Date(`${first}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
  const more = dates.length - 1;
  return more > 0 ? `${label} (+${more} more date${more > 1 ? 's' : ''})` : label;
}

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Combine one source's listings into one map entry per fair and venue, upcoming London dates only. */
export function buildFairs(sourceId, listings, places, today) {
  const fairs = new Map();
  const sorted = listings
    .map((l) => ({ ...l, dates: l.dates.filter((d) => d >= today) }))
    .filter((l) => l.dates.length > 0 && places.get(l.postcode)?.region === 'London')
    .sort((a, b) => a.dates[0].localeCompare(b.dates[0]));

  for (const listing of sorted) {
    const id = `${sourceId}-${slug(listing.name)}-${slug(listing.postcode)}`;
    const existing = fairs.get(id);
    if (existing) {
      existing.next_dates = [...new Set([...existing.next_dates, ...listing.dates])].sort();
    } else {
      const { lat, lng } = places.get(listing.postcode);
      fairs.set(id, {
        id, name: listing.name, lat, lng, type: 'fair', date: '',
        next_dates: listing.dates, address: listing.address, url: listing.url, source: sourceId,
      });
    }
  }
  return [...fairs.values()];
}

/** Previously saved fairs for a source that couldn't be read this time, minus dates that have passed. */
export function keepUpcoming(previous, sourceId, today) {
  return previous
    .filter((f) => f.source === sourceId)
    .map((f) => ({ ...f, next_dates: (f.next_dates ?? []).filter((d) => d >= today) }))
    .filter((f) => f.next_dates.length > 0);
}

/** Sort by next date, write the date labels, and separate pins that share a venue. */
export function finalise(fairs) {
  const used = new Set();
  return [...fairs]
    .sort((a, b) => a.next_dates[0].localeCompare(b.next_dates[0]) || a.name.localeCompare(b.name))
    .map((fair) => {
      let { lng } = fair;
      while (used.has(`${fair.lat},${lng}`)) lng = Number((lng + NUDGE_DEGREES).toFixed(6));
      used.add(`${fair.lat},${lng}`);
      return { ...fair, lng, date: describeDates(fair.next_dates) };
    });
}
