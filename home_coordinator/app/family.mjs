// The family calendar. The hub keeps its own profiles (people and labels, each with a colour), its own list of
// calendars (each linked to one or more profiles, or hidden) and its own hot lunches, in one file
// (FAMILY_FILE, /data/family.json in the Home Assistant app).
//
// Calendars are feeds the hub downloads itself every 15 minutes: a Google calendar's "secret address in iCal
// format", a public school calendar, a sports team link, an Apple share link. View only: nobody adds events here.
// Feed links are secrets. They stay in family.json on the server and are never sent to the browser.
import ICAL from 'ical.js';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const FILE = process.env.FAMILY_FILE || join(process.env.HOME || '/tmp', '.home-coordinator', 'family.json');
const FEED_MS = 15 * 60 * 1000;          // re-download a feed at most every 15 minutes
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const NONE = 'none';              // the "Uncategorized" category: events whose calendar has no profile yet

// ---- the file --------------------------------------------------------------------------------------------
let fam = null;
function blank() { return { version: 1, profiles: [], calendars: [], lunches: [] }; }
export async function family() {
  if (fam) return fam;
  try { fam = { ...blank(), ...JSON.parse(await readFile(FILE, 'utf8')) }; } catch { fam = blank(); }
  return fam;
}
let saving = Promise.resolve();
async function save() {
  const text = JSON.stringify(fam, null, 1);
  saving = saving.then(async () => {
    await mkdir(dirname(FILE), { recursive: true });
    await writeFile(FILE + '.tmp', text, { mode: 0o600 });
    await rename(FILE + '.tmp', FILE);
  });
  return saving;
}
// The offline preview (dev-family.mjs) starts from a made-up family.
export async function replaceFamily(data) { fam = { ...blank(), ...data }; feeds.clear(); await save(); }

// ---- feeds -------------------------------------------------------------------------------------------------
const feeds = new Map();   // calendar id -> { at, url, events: [ICAL.Event masters], error, okAt, count }

function kindOf(url) {
  const h = hostOf(url);
  if (/calendar\.google\.com$/.test(h)) return 'google';
  if (/icloud\.com$/.test(h)) return 'apple';
  return 'link';
}
function hostOf(url) { try { return new URL(String(url).replace(/^webcal:/i, 'https:')).hostname; } catch { return ''; } }

// Parse an iCalendar feed into its events. Repeating events keep their changed and cancelled single dates
// (RECURRENCE-ID exceptions are tied to their master, EXDATEs are honoured by ical.js's iterator).
export function parseFeed(text) {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) { try { ICAL.TimezoneService.register(tz); } catch { /* a broken zone: times read as local */ } }
  const masters = new Map(), loose = [];
  const all = root.getAllSubcomponents('vevent').map((v) => new ICAL.Event(v));
  for (const e of all) if (!e.isRecurrenceException()) masters.set(e.uid + '|' + masters.size, e);
  const byUid = new Map(); for (const e of masters.values()) byUid.set(e.uid, e);
  for (const e of all) {
    if (!e.isRecurrenceException()) continue;
    const m = byUid.get(e.uid);
    if (m && m.isRecurring()) m.relateException(e); else loose.push(e);
  }
  return [...masters.values(), ...loose];
}

// A personal Google calendar with years of history can be several megabytes and slow to send, so the whole download
// (headers and body) gets 90 seconds. The timer covers reading the body too, so that error is caught here as well.
const DOWNLOAD_MS = Number(process.env.CALENDAR_TIMEOUT_MS || 90000);
async function download(url) {
  let r, text;
  try {
    r = await fetch(String(url).replace(/^webcal:/i, 'https:'), { headers: { 'user-agent': 'home-coordinator', accept: 'text/calendar,*/*' }, signal: AbortSignal.timeout(DOWNLOAD_MS), redirect: 'follow' });
    if (r.ok) text = await r.text();
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'The calendar took too long to send. Trying again in 15 minutes.' : "Couldn't reach that address. Check the link and try again.");
  }
  if (!r.ok) throw new Error(r.status === 404 ? 'The link no longer works (404). It may have been reset.' : `The calendar's server answered ${r.status}.`);
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("That link doesn't lead to a calendar feed.");
  return text;
}

// The feed for one calendar, downloaded at most every 15 minutes. A failed download keeps the last good copy.
// The last good copy of each feed is also kept on disk (feeds/ beside family.json, 0.9.3), so after a restart the
// hub shows it straight away instead of making the first page wait for every calendar to download again. A copy
// older than 15 minutes is served as is while a fresh one downloads in the background.
const FEED_DIR = join(dirname(FILE), 'feeds');
const feedPath = (c) => join(FEED_DIR, String(c.id).replace(/[^\w-]/g, '_') + '.ics');
const inflight = new Map();         // calendar id -> the download under way, so Today, Calendar and Family share one
const fromDisk = new Map();         // calendar id -> the read of its saved copy, done once per start
async function savedFeed(c) {
  if (!fromDisk.has(c.id)) fromDisk.set(c.id, (async () => {
    try {
      const saved = JSON.parse(await readFile(feedPath(c), 'utf8'));
      if (saved.url !== c.url || feeds.has(c.id)) return;
      const events = parseFeed(saved.text);
      if (!feeds.has(c.id)) feeds.set(c.id, { at: saved.at, url: c.url, events, okAt: saved.at, count: events.length, error: '' });
    } catch { /* no saved copy yet */ }
  })());
  return fromDisk.get(c.id);
}
async function feed(c, force = false) {
  if (!c.url) return null;
  if (!feeds.has(c.id)) await savedFeed(c);
  const f = feeds.get(c.id);
  const fresh = f && f.url === c.url && Date.now() - f.at < FEED_MS;
  if (fresh && !force) return f;
  const p = inflight.get(c.id) || readFeed(c, f).finally(() => inflight.delete(c.id));
  inflight.set(c.id, p);
  // A stale copy is shown while the new one downloads; a forced read, or no copy at all, waits for it.
  if (f && f.url === c.url && f.events && !force) { p.catch(() => {}); return f; }
  return p;
}
async function readFeed(c, f) {
  const next = { at: Date.now(), url: c.url, events: f?.url === c.url ? f.events : null, okAt: f?.url === c.url ? f.okAt : null, error: '' };
  try {
    const text = await download(c.url);
    next.events = parseFeed(text); next.okAt = Date.now(); next.count = next.events.length;
    mkdir(FEED_DIR, { recursive: true }).then(() => writeFile(feedPath(c) + '.tmp', JSON.stringify({ url: c.url, at: next.at, text }), { mode: 0o600 }))
      .then(() => rename(feedPath(c) + '.tmp', feedPath(c))).catch(() => {});
  } catch (e) { next.error = String(e.message || e).slice(0, 200); }
  feeds.set(c.id, next);
  return next;
}
function feedStatus(c) {
  if (!c.url) return { state: 'needs-link', message: 'Needs its link' };
  const f = feeds.get(c.id);
  if (!f || f.url !== c.url) return { state: 'unknown', message: 'Not read yet' };
  if (f.error && !f.events) return { state: 'error', message: f.error };
  if (f.error) return { state: 'stale', message: `Not updating: ${f.error}`, okAt: f.okAt };
  return { state: 'ok', message: '', okAt: f.okAt };
}

// ---- events in a date range ----------------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
const dateOf = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;
function nextDay(s) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
function plainNotes(s) {
  return s ? String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000) : '';
}

// One calendar's events between two local days (YYYY-MM-DD, inclusive), in the shape the web app's calendar expects:
// all-day events run 00:00Z to the next day's 00:00Z, timed ones are real instants.
// Where to start a recurring event's expansion. A daily or weekly rule without COUNT repeats on a fixed period, so
// the expansion can start at the last whole period before the range instead of walking every week since 2012
// (0.9.10: on a Pi, walking a long-running personal calendar from the start blocked the hub for seconds per request).
const DAY_MS = 86400000;
function fastStart(ev, lo) {
  try {
    const rule = ev.component.getFirstPropertyValue('rrule');
    if (!rule || rule.count || !['DAILY', 'WEEKLY'].includes(rule.freq)) return undefined;
    const period = (rule.freq === 'WEEKLY' ? 7 : 1) * (rule.interval || 1);
    const days = Math.floor((lo.getTime() - 60 * DAY_MS - ev.startDate.toJSDate().getTime()) / DAY_MS);
    const skip = Math.floor(days / period) * period;
    if (skip <= 0) return undefined;
    const t = ev.startDate.clone();
    t.adjust(skip, 0, 0, 0);
    return t;
  } catch { return undefined; }
}
export function expand(c, masters, from, to) {
  const lo = new Date(from + 'T00:00:00'), hi = new Date(nextDay(to) + 'T00:00:00');
  const out = [];
  const add = (item, s, e) => {
    if (String(item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return;
    let start, end, allDay = s.isDate;
    if (allDay) {
      const a = dateOf(s), b = e && e.isDate && dateOf(e) > a ? dateOf(e) : nextDay(a);
      if (b <= from || a > to) return;
      start = `${a}T00:00:00.000Z`; end = `${b}T00:00:00.000Z`;
    } else {
      const sj = s.toJSDate(), ej = e ? e.toJSDate() : sj;
      if (ej < lo || sj >= hi || (ej.getTime() === sj.getTime() && sj < lo)) return;
      start = sj.toISOString(); end = (ej < sj ? sj : ej).toISOString();
    }
    out.push({ id: `${c.id}:${item.uid}:${start}`, title: item.summary || '(no title)', start, end, allDay,
      location: item.location ? String(item.location).split('\n')[0] : '', who: c.profiles?.length ? c.profiles.map(String) : [NONE],
      cal: c.name, notes: plainNotes(item.description) });
  };
  for (const ev of masters) {
    try {
      if (!ev.isRecurring()) { add(ev, ev.startDate, ev.endDate); continue; }
      const it = ev.iterator(fastStart(ev, lo));
      // Occurrences that start well before the range are skipped before getOccurrenceDetails, which is the slow
      // part: a weekly event from 2012 otherwise costs hundreds of full lookups per request on a Pi (0.9.10).
      const early = lo.getTime() - 40 * 86400000;
      for (let n = 0, t; n < 20000 && (t = it.next()); n++) {
        const tj = t.toJSDate();
        if (tj >= hi) break;
        if (tj.getTime() < early) continue;
        const d = ev.getOccurrenceDetails(t);
        add(d.item, d.startDate, d.endDate);
      }
    } catch { /* one broken event shouldn't hide the rest */ }
  }
  return out;
}

export function categories() {
  const f = fam;
  const cats = [...f.profiles].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((p) => ({ id: String(p.id), name: p.name, color: p.color, person: !!p.person, avatar: null, musicUser: p.musicUser || '' }));
  return [...cats, { id: NONE, name: 'Uncategorized', color: '#CBBCBF', person: false, avatar: null }];
}

export function lunchesBetween(from, to) {
  return (fam.lunches || []).filter((l) => l.date >= from && l.date <= to).map((l) => ({ date: l.date, who: l.who.map(String), dish: l.dish || '' }));
}

// The hub's answer for /cal.
export async function nativeCalendar(from, to) {
  await family();
  const cals = fam.calendars.filter((c) => !c.hidden && c.url);
  const got = await Promise.all(cals.map((c) => feed(c).then(async (f) => {
    if (!f?.events) return [];
    // Expanded events are kept per feed copy and range, so Today, Calendar and every tablet share one expansion,
    // and the event loop gets a breather between calendars so music and the live connection stay responsive.
    const key = `${from}|${to}`;
    if (!f.expanded || f.expanded.at !== f.okAt) f.expanded = { at: f.okAt, ranges: new Map() };
    const hit = f.expanded.ranges.get(key);
    if (hit) return hit;
    await new Promise((r) => setImmediate(r));
    const events = expand(c, f.events, from, to);
    if (f.expanded.ranges.size >= 8) f.expanded.ranges.delete(f.expanded.ranges.keys().next().value);
    f.expanded.ranges.set(key, events);
    return events;
  }).catch(() => [])));
  // The same event on two calendars (a game on the kid's team feed and on a parent's calendar) shows once, with
  // both calendars' people on it.
  const merged = new Map();
  for (const e of got.flat()) {
    const k = `${e.title.trim().toLowerCase()}|${e.start}|${e.end}`, m = merged.get(k);
    if (!m) { merged.set(k, { ...e }); continue; }
    m.who = [...new Set([...m.who, ...e.who])].filter((w, _, all) => w !== NONE || all.length === 1);
    if (e.cal && !m.cal.split(' · ').includes(e.cal)) m.cal += ` · ${e.cal}`;
    if (!m.location) m.location = e.location;
    if (!m.notes) m.notes = e.notes;
  }
  const bad = cals.filter((c) => ['error', 'stale'].includes(feedStatus(c).state)).map((c) => c.name);
  return {
    status: { state: 'ok', message: bad.length ? `Not updating: ${bad.join(', ')}` : '' },
    categories: categories(), events: [...merged.values()], lunches: lunchesBetween(from, to), source: 'hub',
  };
}

// ---- what the Family settings screen sees (never the links) -----------------------------------------------
export async function publicFamily() {
  await family();
  return {
    profiles: categories().filter((c) => c.id !== NONE),
    calendars: fam.calendars.map((c) => ({ id: c.id, name: c.name, kind: c.url ? kindOf(c.url) : c.kind || 'link', host: hostOf(c.url),
      hasLink: !!c.url, profiles: (c.profiles || []).map(String), hidden: !!c.hidden, reviewed: !!c.reviewed, from: c.from || 'hub', status: feedStatus(c) })),
    dishes: recentDishes(),
  };
}
function recentDishes() {
  const n = new Map();
  for (const l of fam.lunches || []) if (l.dish) n.set(l.dish, (n.get(l.dish) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([d]) => d);
}

// The next few events of one calendar, so whoever sets it up can tell whose it is while reviewing.
export async function preview(id) {
  await family();
  const c = fam.calendars.find((x) => x.id === id);
  if (!c) throw new Error('No such calendar');
  if (!c.url) return { status: feedStatus(c), events: [] };
  const f = await feed(c);
  const today = new Date(), from = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const to = new Date(today.getTime() + 120 * 86400000).toISOString().slice(0, 10);
  const evs = f?.events ? expand(c, f.events, from, to).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 6) : [];
  return { status: feedStatus(c), events: evs.map((e) => ({ title: e.title, start: e.start, allDay: e.allDay })) };
}

// ---- changes from the Family settings screen ----------------------------------------------------------------
const COLOR = /^#[0-9a-fA-F]{6}$/;
const clean = (s, n = 60) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

export async function saveProfile(p) {
  await family();
  const name = clean(p.name, 40);
  if (!name) throw new Error('A profile needs a name');
  if (p.color && !COLOR.test(p.color)) throw new Error('Pick a colour');
  let cur = p.id && fam.profiles.find((x) => x.id === String(p.id));
  if (!cur) { cur = { id: `p-${randomUUID().slice(0, 8)}`, order: Math.max(0, ...fam.profiles.map((x) => x.order ?? 0)) + 1, color: '#4A86E7', person: true }; fam.profiles.push(cur); }
  Object.assign(cur, { name, ...(p.color ? { color: p.color } : {}), ...(typeof p.person === 'boolean' ? { person: p.person } : {}) });
  // 1.0.5: the person's Music Assistant user name, so the Music tab's "Listening as" follows the profiles.
  if (typeof p.musicUser === 'string') { const u = clean(p.musicUser, 80); if (u) cur.musicUser = u; else delete cur.musicUser; }
  await save();
  return cur;
}
// Profiles that name a Music Assistant user, in profile order: [{ user, name, color }].
export async function musicProfiles() {
  await family();
  return [...fam.profiles].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).filter((p) => p.musicUser).map((p) => ({ user: p.musicUser, name: p.name, color: p.color }));
}
export async function moveProfile(id, dir) {
  await family();
  const list = [...fam.profiles].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const i = list.findIndex((x) => x.id === id), j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, k) => { x.order = k + 1; });
  await save();
}
export async function deleteProfile(id) {
  await family();
  fam.profiles = fam.profiles.filter((x) => x.id !== id);
  for (const c of fam.calendars) c.profiles = (c.profiles || []).filter((x) => x !== id);
  fam.lunches = (fam.lunches || []).map((l) => ({ ...l, who: l.who.filter((x) => x !== id) })).filter((l) => l.who.length);
  await save();
}

function checkLink(url) {
  const u = clean(url, 2000).replace(/^webcal:/i, 'https:');
  let parsed; try { parsed = new URL(u); } catch { throw new Error("That doesn't look like a link."); }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('Calendar links start with https:// or webcal://');
  return u;
}
// Add or change a calendar. A new link is tried straight away, so a bad paste says so on the spot.
export async function saveCalendar(c) {
  await family();
  let cur = c.id && fam.calendars.find((x) => x.id === c.id);
  const url = c.url !== undefined && c.url !== '' ? checkLink(c.url) : undefined;
  if (!cur) {
    if (!url) throw new Error('Paste the calendar\'s link');
    cur = { id: `c-${randomUUID().slice(0, 8)}`, name: '', url: '', profiles: [], hidden: false, reviewed: false, from: 'hub', added: new Date().toISOString() };
  }
  if (url) {
    const text = await download(url);   // throws a friendly message on a bad link
    const events = parseFeed(text);
    feeds.set(cur.id, { at: Date.now(), url, events, okAt: Date.now(), count: events.length, error: '' });
    cur.url = url;
    if (!cur.name) {
      try { cur.name = clean(new ICAL.Component(ICAL.parse(text)).getFirstPropertyValue('x-wr-calname'), 60); } catch { /* no name in the feed */ }
    }
  }
  if (c.name !== undefined && clean(c.name)) cur.name = clean(c.name);
  if (!cur.name) cur.name = hostOf(cur.url) || 'Calendar';
  if (Array.isArray(c.profiles)) { const ok = new Set(fam.profiles.map((p) => p.id)); cur.profiles = c.profiles.map(String).filter((x) => ok.has(x)); }
  if (typeof c.hidden === 'boolean') cur.hidden = c.hidden;
  if (typeof c.reviewed === 'boolean') cur.reviewed = c.reviewed;
  if (!fam.calendars.includes(cur)) fam.calendars.push(cur);
  await save();
  return cur.id;
}
export async function deleteCalendar(id) {
  await family();
  fam.calendars = fam.calendars.filter((x) => x.id !== id);
  feeds.delete(id); fromDisk.delete(id);
  await unlink(feedPath({ id })).catch(() => {});   // its saved copy holds private events
  await save();
}

// ---- hot lunches (the week grid in Family settings) ---------------------------------------------------------
// One entry per kid per day: { date, who: [profile id], dish }. A kid is a person profile, named or by id.
function kidId(k) {
  const s = String(k ?? '').trim().toLowerCase();
  const people = fam.profiles.filter((p) => p.person);
  const p = people.find((x) => x.id.toLowerCase() === s) || people.find((x) => x.name.toLowerCase() === s)
    || people.find((x) => x.name.toLowerCase().split(/\s+/)[0] === s.split(/\s+/)[0]);
  if (!p) throw new Error(`No profile called "${k}". Profiles: ${people.map((x) => x.name).join(', ')}`);
  return p.id;
}
export async function setLunches(entries) {
  await family();
  if (!Array.isArray(entries) || !entries.length) throw new Error('No hot lunches given');
  // Check every entry first, so a bad one changes nothing.
  const todo = entries.slice(0, 400).map((e) => {
    if (!DAY.test(String(e.date || ''))) throw new Error(`"${e.date}" isn't a date (YYYY-MM-DD)`);
    return { date: e.date, id: kidId(e.kid ?? e.who), dish: clean(e.dish, 80) };
  });
  const done = [];
  for (const { date, id, dish } of todo) {
    const e = { date };
    fam.lunches = fam.lunches.filter((l) => !(l.date === e.date && l.who.length === 1 && l.who[0] === id));
    fam.lunches.push({ date: e.date, who: [id], dish });
    done.push({ date: e.date, kid: fam.profiles.find((p) => p.id === id).name, dish });
  }
  fam.lunches.sort((a, b) => a.date.localeCompare(b.date));
  await save();
  return done;
}
export async function clearLunches(kid, dates) {
  await family();
  const id = kidId(kid);
  const set = new Set((dates || []).map(String));
  const before = fam.lunches.length;
  fam.lunches = fam.lunches.map((l) => (set.has(l.date) && l.who.includes(id) ? { ...l, who: l.who.filter((x) => x !== id) } : l)).filter((l) => l.who.length);
  await save();
  return before - fam.lunches.length;
}
export async function listLunches(from, to) {
  await family();
  const name = (id) => fam.profiles.find((p) => p.id === id)?.name || id;
  return lunchesBetween(from, to).map((l) => ({ date: l.date, kids: l.who.map(name), dish: l.dish }));
}
