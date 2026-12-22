// Organiser-run sites that publish exact dates and full addresses.
// Each parser reads the page text directly: nothing is inferred by an AI model,
// so a fair only appears if the organiser has listed that date.
//
// A parser returns every listing it can read, past or future, as
//   { name, dates: ['YYYY-MM-DD', ...], postcode, address, url }
// Returning nothing at all means the page has changed and is treated as a failure.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/;
const MAX_EVENT_DAYS = 14;

// Venues that organisers list by name only, without a postcode.
const KNOWN_VENUES = {
  'Big Penny Social': 'Big Penny Social, 1 Priestley Way, London E17 6AL',
};

/** Build an ISO date, returning null if it isn't real or contradicts the stated weekday. */
export function toIsoDate(day, month, year, weekday) {
  const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  const d = new Date(Date.UTC(Number(year), m, Number(day)));
  if (m < 0 || d.getUTCMonth() !== m || d.getUTCDate() !== Number(day)) return null;
  if (weekday && WEEKDAYS[d.getUTCDay()] !== weekday.slice(0, 3).toLowerCase()) return null;
  return d.toISOString().slice(0, 10);
}

/** Every day from start to end. An end before the start is an organiser typo: keep the start day. */
export function expandDates(start, end) {
  if (!start) return [];
  if (!end || end <= start) return [start];
  const dates = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86_400_000) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates.length > MAX_EVENT_DAYS ? [start] : dates;
}

export function findPostcode(text) {
  const match = text.toUpperCase().match(POSTCODE);
  return match ? `${match[1]} ${match[2]}` : null;
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function parseJudys(markdown) {
  const pattern = /\[([^\]]+)\]\((https:\/\/judysvintagefair\.com\/markets\/[^)\s]+)\)\s+(\w{3}) (\d{1,2}) (\w+) (\d{4}) · ([^\n]+)/g;
  return [...markdown.matchAll(pattern)].map(([, name, url, weekday, day, month, year, rest]) => ({
    name: name.replace(/^judys\b/, "Judy's"),
    dates: expandDates(toIsoDate(day, month, year, weekday)),
    postcode: findPostcode(rest),
    // rest is "10:30am – 3:30pm · Venue · Street address"
    address: rest.split(' · ').slice(1).join(', ').trim(),
    url,
  }));
}

function parseHackneyFlea(markdown) {
  const pattern = /(\w{3}), (\w{3}) (\d{1,2}), (\d{4}) - (\w{3}), (\w{3}) (\d{1,2}), (\d{4})[\s\S]*?\n## ([^\n]+)\n+([^\n]+)([\s\S]*?)(?=\n\w{3}, \w{3} \d{1,2}, \d{4} - |$)/g;
  return [...markdown.matchAll(pattern)].map((m) => {
    const listed = m[10].split(/\s*\*{0,2}\[/)[0].trim();
    const address = KNOWN_VENUES[listed] ?? listed;
    const tickets = m[11].match(/\]\((https:\/\/www\.eventbrite\.co\.uk\/e\/[^)\s]+)\)/);
    return {
      name: m[9].trim(),
      dates: expandDates(toIsoDate(m[3], m[2], m[4], m[1]), toIsoDate(m[7], m[6], m[8], m[5])),
      postcode: findPostcode(address),
      address,
      url: tickets ? tickets[1] : 'https://hackneyfleamarket.com/',
    };
  });
}

function parseSoLastCentury(markdown) {
  // Dates and the address both come from each listing's "Google Calendar" link.
  const pattern = /^# \[([^\]]+)\]\((https:\/\/www\.solastcenturyfair\.co\.uk\/next-events\/[^)\s]+)\)([\s\S]*?)dates=(\d{4})(\d{2})(\d{2})T\w+\/(\d{4})(\d{2})(\d{2})T\w+&location=([^)\s]+)\)/gm;
  return [...markdown.matchAll(pattern)].map((m) => {
    const location = decode(m[10]);
    const venue = m[3].match(/\n-\s*\n([^\n]+)\n/);
    return {
      name: `So Last Century: ${m[1].trim()}`,
      dates: expandDates(`${m[4]}-${m[5]}-${m[6]}`, `${m[7]}-${m[8]}-${m[9]}`),
      postcode: findPostcode(location),
      address: [venue?.[1].trim(), location.replace(/, United Kingdom$/, '')].filter(Boolean).join(', '),
      url: m[2],
    };
  });
}

function parseGoEast(markdown) {
  const pattern = /^#{2,6} ([^\n]+)\n+\*\*Date\/Time:\*\* ([^\n]+)\n+\*\*Location:\*\* ([^\n]+)/gm;
  return [...markdown.matchAll(pattern)].map(([, name, when, address]) => {
    const dates = [];
    // Handles "Saturday 23 January 2027" and "12–13 & 19–20 December 2026".
    const main = when.split('|')[0].replace(/\\/g, '');
    const m = main.match(/^(?:([A-Z][a-z]+day)\s+)?([\d\s–&,-]+)\s+([A-Z][a-z]+)\s+(\d{4})/);
    if (m) {
      for (const part of m[2].split(/[&,]/)) {
        const [first, last] = part.split(/[–-]/).map((s) => s.trim());
        dates.push(...expandDates(toIsoDate(first, m[3], m[4], m[1]), last && toIsoDate(last, m[3], m[4])));
      }
    }
    return { name: name.trim(), dates, postcode: findPostcode(address), address: address.trim(), url: 'https://www.goeast.uk/' };
  });
}

function parseFrockMe(markdown, today) {
  // The site gives a weekday but no year ("SUNDAY 7TH FEBRUARY"), so use the
  // year, this one or next, in which that date falls on that weekday.
  const m = markdown.match(/\b((?:MON|TUES|WEDNES|THURS|FRI|SATUR|SUN)DAY) (\d{1,2})(?:ST|ND|RD|TH) ([A-Z]+)\b/i);
  if (!m) return [];
  const year = Number(today.slice(0, 4));
  const candidates = [year, year + 1].map((y) => toIsoDate(m[2], m[3], y, m[1])).filter(Boolean);
  const date = candidates.find((d) => d >= today) ?? candidates[0];
  const venue = markdown.slice(m.index).split('\n').find((line) => findPostcode(line));
  if (!date || !venue) return [];
  const address = venue.replace(/\s*\\?\|\s*/g, ', ').trim();
  return [{
    name: 'Frock Me! Vintage Fashion Fair',
    dates: [date],
    postcode: findPostcode(address),
    address,
    url: 'https://www.frockmevintagefashion.com/',
  }];
}

export const sources = [
  { id: 'judys', url: 'https://judysvintagefair.com/calendar', parse: parseJudys },
  { id: 'hackney-flea', url: 'https://hackneyfleamarket.com/', parse: parseHackneyFlea },
  { id: 'so-last-century', url: 'https://www.solastcenturyfair.co.uk/next-events', parse: parseSoLastCentury },
  { id: 'go-east', url: 'https://www.goeast.uk/', parse: parseGoEast },
  { id: 'frock-me', url: 'https://www.frockmevintagefashion.com/', parse: parseFrockMe },
];
