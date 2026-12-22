import test from 'node:test';
import assert from 'node:assert/strict';
import { sources, toIsoDate, expandDates } from './lib/fairSources.js';
import { buildFairs, finalise, keepUpcoming } from './lib/buildFairs.js';

const TODAY = '2026-12-22';
const parse = (id, text) => sources.find((s) => s.id === id).parse(text, TODAY);
const places = new Map([
  ['N1 1AA', { lat: 51.5, lng: -0.1, region: 'London' }],
  ['BS1 1AA', { lat: 51.4, lng: -2.5, region: 'South West' }],
]);
const listing = (over) => ({ name: 'Fair', dates: ['2027-01-16'], postcode: 'N1 1AA', address: 'Hall, N1 1AA', url: 'u', ...over });

test('dates that do not exist or contradict the weekday are rejected', () => {
  assert.equal(toIsoDate('16', 'January', '2027', 'Sat'), '2027-01-16');
  assert.equal(toIsoDate('16', 'January', '2027', 'Sun'), null);
  assert.equal(toIsoDate('31', 'February', '2027'), null);
});

test('date ranges expand, and an end before the start is ignored', () => {
  assert.deepEqual(expandDates('2027-01-09', '2027-01-10'), ['2027-01-09', '2027-01-10']);
  assert.deepEqual(expandDates('2027-03-07', '2027-02-07'), ['2027-03-07']);
});

test("Judy's calendar", () => {
  const [fair] = parse('judys', '[judys Test Market](https://judysvintagefair.com/markets/test-1)\n\nSat 16 January 2027 · 10:30am – 3:30pm · Test Hall · 1 Road, London N1 1AA\n\nText');
  assert.deepEqual(fair, { name: "Judy's Test Market", dates: ['2027-01-16'], postcode: 'N1 1AA', address: 'Test Hall, 1 Road, London N1 1AA', url: 'https://judysvintagefair.com/markets/test-1' });
});

test('Hackney Flea Market list', () => {
  const entry = (when, name) => `${when} \\|\n\n10:00 am - 5:00 pm\n\n## ${name}\n\n1 Road. N1 1AA **[(map)](https://maps.app.goo.gl/x)**\n\n[**book  tickets**](https://www.eventbrite.co.uk/e/${name.toLowerCase()}-1)\n\n`;
  const fairs = parse('hackney-flea', entry('Sat, Jan 9, 2027 - Sun, Jan 10, 2027', 'One') + entry('Sun, Mar 7, 2027 - Sun, Feb 7, 2027', 'Two'));
  assert.deepEqual(fairs.map((f) => [f.name, f.dates, f.address, f.url]), [
    ['One', ['2027-01-09', '2027-01-10'], '1 Road. N1 1AA', 'https://www.eventbrite.co.uk/e/one-1'],
    ['Two', ['2027-03-07'], '1 Road. N1 1AA', 'https://www.eventbrite.co.uk/e/two-1'],
  ]);
});

test('So Last Century events', () => {
  const [fair] = parse('so-last-century', '# [TEST Fair](https://www.solastcenturyfair.co.uk/next-events/test)\n\n- Sat, 5 Dec 2026\n-\nTest Hall\n\n[(map)](http://maps.google.com/?q=x)\n- [Google Calendar](http://www.google.com/calendar/event?action=TEMPLATE&text=TEST&dates=20261205T100000Z/20261206T170000Z&location=1%20Road%2C%20London%2C%20N1%201AA%2C%20United%20Kingdom) [ICS](x)');
  assert.deepEqual(fair.dates, ['2026-12-05', '2026-12-06']);
  assert.equal(fair.address, 'Test Hall, 1 Road, London, N1 1AA');
});

test('Go East events, including split date ranges', () => {
  const entry = (when) => `##### Test Market\n\n**Date/Time:** ${when} \\| 2pm–7pm\n\n**Location:** 1 Road, London N1 1AA\n\n`;
  assert.deepEqual(parse('go-east', entry('Saturday 23 January 2027'))[0].dates, ['2027-01-23']);
  assert.deepEqual(parse('go-east', entry('12–13 & 19–20 December 2026'))[0].dates, ['2026-12-12', '2026-12-13', '2026-12-19', '2026-12-20']);
});

test('Frock Me works out the year from the weekday', () => {
  const [fair] = parse('frock-me', '## SUNDAY 7TH FEBRUARY\n\nTOWN HALL \\| ROAD N1 1AA\n');
  assert.deepEqual([fair.dates, fair.address], [['2027-02-07'], 'TOWN HALL, ROAD N1 1AA']);
});

test('an error page yields no listings from any source', () => {
  for (const s of sources) assert.deepEqual(s.parse("# We're sorry, we can't find the page\n\nMore news from 2027", TODAY), []);
});

test('past and non-London fairs are dropped, and repeat dates share one pin', () => {
  const fairs = buildFairs('s', [
    listing({ dates: ['2027-02-20'] }), listing({ dates: ['2026-12-01', '2027-01-16'] }),
    listing({ name: 'Old', dates: ['2026-12-01'] }), listing({ name: 'Bristol', postcode: 'BS1 1AA' }),
  ], places, TODAY);
  assert.equal(fairs.length, 1);
  assert.deepEqual(fairs[0].next_dates, ['2027-01-16', '2027-02-20']);
  assert.equal(finalise(fairs)[0].date, 'Sat 16 Jan 2027 (+1 more date)'.replace('Sat 16', 'Sat, 16'));
});

test('fairs at the same venue get separate pins, and stay put when re-saved', () => {
  const once = finalise(buildFairs('s', [listing({ name: 'A' }), listing({ name: 'B' })], places, TODAY));
  assert.notEqual(once[0].lng, once[1].lng);
  assert.deepEqual(finalise(once), once);
});

test('a broken source keeps its own upcoming fairs only', () => {
  const saved = [
    { id: 1, source: 's', next_dates: ['2026-12-01', '2027-01-16'] },
    { id: 2, source: 's', next_dates: ['2026-12-01'] },
    { id: 3, source: 'other', next_dates: ['2027-01-16'] },
    { id: 4, name: 'legacy entry without a source' },
  ];
  assert.deepEqual(keepUpcoming(saved, 's', TODAY), [{ id: 1, source: 's', next_dates: ['2027-01-16'] }]);
});
