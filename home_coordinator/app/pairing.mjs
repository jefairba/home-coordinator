// Tablet pairing for the hub's own page on the home network (port 8787 by default).
//
// Anyone on the Wi-Fi can reach that port, and through the hub's /ha socket, the house. So a browser has to be
// paired once: the page asks for a six-digit code, which only someone signed in to Home Assistant can see (the
// Tablets page, opened from Home Coordinator in the HA sidebar). A paired browser keeps a long-lived HttpOnly cookie.
// The sidebar panel (HA ingress) needs no pairing: HA has already signed that person in.
//
// Tablets live in PAIRING_FILE (/data/pairing.json in the HA app). Only a hash of each cookie is stored.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const FILE = process.env.PAIRING_FILE || join(process.env.HOME || '/tmp', '.home-coordinator', 'pairing.json');
// Cookies don't keep ports apart, so a second copy on another port (the beta on :8788) uses its own cookie name;
// the main app keeps the original name so paired tablets stay paired.
const PORT = Number(process.env.PORT || 8787);
export const COOKIE = PORT === 8787 ? 'homeos_tablet' : `homeos_tablet_${PORT}`;
const YEARS_10 = 10 * 365 * 24 * 3600;

let state = null;                 // { tablets: [{ id, name, hash, pairedAt, lastSeen }] }
let code = newCode();
let failures = 0, lockedUntil = 0;

function newCode() { return String(randomInt(0, 1000000)).padStart(6, '0'); }
const sha = (s) => createHash('sha256').update(s).digest('hex');

async function load() {
  if (state) return state;
  try { state = JSON.parse(await readFile(FILE, 'utf8')); } catch { state = {}; }
  state.tablets ||= [];
  return state;
}
async function save() {
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await rename(tmp, FILE);
}

function cookieValue(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`));
  return m ? m[1] : '';
}

// The paired tablet this request comes from, or null.
export async function tabletFor(req) {
  const v = cookieValue(req);
  if (!v) return null;
  const h = Buffer.from(sha(v), 'hex');
  const t = (await load()).tablets.find((x) => x.hash.length === 64 && timingSafeEqual(Buffer.from(x.hash, 'hex'), h));
  if (t) {
    const day = new Date().toISOString().slice(0, 10);
    if ((t.lastSeen || '').slice(0, 10) !== day) { t.lastSeen = new Date().toISOString(); save().catch(() => {}); }
  }
  return t || null;
}

// Try a code. Five wrong tries lock pairing for a minute, so the code can't be guessed by brute force.
export async function pair(tryCode, name) {
  if (Date.now() < lockedUntil) return { ok: false, error: 'Too many wrong codes. Wait a minute and try again.' };
  if (String(tryCode || '').trim() !== code) {
    if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 60000; code = newCode(); }
    return { ok: false, error: "That code doesn't match. Check the Tablets page in Home Coordinator." };
  }
  failures = 0;
  code = newCode();               // a code works once
  const token = randomBytes(32).toString('base64url');
  const tablet = { id: randomBytes(6).toString('hex'), name: String(name || 'Tablet').slice(0, 40), hash: sha(token),
    pairedAt: new Date().toISOString(), lastSeen: new Date().toISOString() };
  (await load()).tablets.push(tablet);
  await save();
  return { ok: true, cookie: `${COOKIE}=${token}; Max-Age=${YEARS_10}; Path=/; HttpOnly; SameSite=Strict` };
}

export async function overview() {
  const s = await load();
  return { code, tablets: s.tablets.map(({ hash, ...t }) => t) };
}
export function rotate() { code = newCode(); }
export async function forget(id) {
  const s = await load();
  s.tablets = s.tablets.filter((t) => t.id !== id);
  await save();
}
