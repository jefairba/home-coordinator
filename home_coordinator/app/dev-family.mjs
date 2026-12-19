// The offline preview's family (DEV=1): the sample calendar's made-up profiles and events,
// split into a few feeds the dev server serves itself at /dev-ics/<name>, so Family settings and the feed reader
// can be tried without real links. One feed has a weekly event with a skipped week
// and a moved week, to exercise repeating events.
import { sampleCalendar } from './dev-calendar.mjs';

const FEEDS = [
  ['school', 'School district (public)', ['school'], false],
  ['home', 'Household', ['home'], false],
  ['kids', "Kids' activities", ['p3', 'p4', 'p5', 'p6'], false],
  ['adults', 'Grown-ups', ['p1', 'p2'], true],          // needs its link (like a private Google calendar)
  ['piano', 'Piano lessons', [], false],
];
const port = () => process.env.PORT || 8787;
const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const dateOnly = (iso) => iso.slice(0, 10).replace(/-/g, '');

export function devIcs(name) {
  const f = FEEDS.find(([n]) => n === name);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//kitchen-hub//dev//EN', `X-WR-CALNAME:${f ? f[1] : name}`];
  if (name === 'piano') {
    // Weekly on Tuesdays at 4:30 pm New York time, from four weeks ago; next week skipped, the week after moved to Wednesday.
    const t = new Date(); t.setHours(16, 30, 0, 0); t.setDate(t.getDate() - ((t.getDay() + 5) % 7) - 28);
    const l = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T163000`;
    const wk = (n) => { const d = new Date(t); d.setDate(d.getDate() + 7 * n); return d; };
    const moved = wk(6); const to = new Date(moved); to.setDate(to.getDate() + 1);
    lines.push('BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
      'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
      'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT', 'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:piano@dev', `DTSTART;TZID=America/New_York:${l(t)}`, 'DURATION:PT45M', 'RRULE:FREQ=WEEKLY;COUNT=20',
      `EXDATE;TZID=America/New_York:${l(wk(5))}`, 'SUMMARY:Piano lesson', 'LOCATION:Music studio\\, Main St', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:piano@dev', `RECURRENCE-ID;TZID=America/New_York:${l(moved)}`, `DTSTART;TZID=America/New_York:${l(to)}`, 'DURATION:PT45M',
      'SUMMARY:Piano lesson (moved)', 'END:VEVENT');
  } else if (f) {
    for (const e of sampleCalendar().events.filter((x) => x.who.some((w) => f[2].includes(w)))) {
      lines.push('BEGIN:VEVENT', `UID:${e.id}@dev`,
        ...(e.allDay ? [`DTSTART;VALUE=DATE:${dateOnly(e.start)}`, `DTEND;VALUE=DATE:${dateOnly(e.end)}`] : [`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end)}`]),
        `SUMMARY:${e.title}`, ...(e.location ? [`LOCATION:${e.location.replace(/,/g, '\\,')}`] : []), 'END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export async function devFamily(fam) {
  const s = sampleCalendar();
  await fam.replaceFamily({
    profiles: s.categories.filter((c) => c.name !== 'Uncategorized').map((c, i) => ({ id: c.id, name: c.name, color: c.color, person: c.person, order: i + 1 })),
    calendars: FEEDS.map(([n, name, who, needsLink]) => ({ id: `dev-${n}`, name, url: needsLink ? '' : `http://127.0.0.1:${port()}/dev-ics/${n}`,
      profiles: n === 'kids' ? ['p3', 'p4'] : who, hidden: false, reviewed: n === 'school', from: 'hub' })),
    lunches: s.lunches.map((l) => ({ date: l.date, who: l.who, dish: l.dish })),
  });
  return { added: FEEDS.map((f) => f[1]), needLinks: ['Grown-ups'], skipped: ['Birthdays'], lunches: s.lunches.length };
}
