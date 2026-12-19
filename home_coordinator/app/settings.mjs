// What this house's Home Coordinator shows (0.10.0): the Settings tab and first-run setup save it here, instead of entity ids
// written into web/config.js. The browser fills in a first guess from Home Assistant (web/setup.js) and the person
// changes it in Settings. Kept in SETTINGS_FILE (/data/settings.json in the HA app).
//
// Secrets (the Recipes key) are kept apart in SECRETS_FILE (/data/secrets.json) and never sent to the browser:
// the browser only learns which provider is set and the key's last four characters.
//   GET  /settings                 -> { settings, setupDone, recipes: { provider, last4, from }, ingress }
//   POST /settings                 {settings, setupDone?} -> saved (whole object, checked below)
//   POST /settings/recipes-key     {provider, key} -> tested with one tiny call, then saved
//   POST /settings/recipes-key-remove
//   GET  /settings/floor-image/<floor id>      -> the picture loaded for that floor of the floor plan (0.11.6)
//   POST /settings/floor-image                 {id, data: 'data:image/jpeg;base64,...'} -> saved beside settings.json
//   POST /settings/floor-image-remove          {id}
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const HOME = join(process.env.HOME || '/tmp', '.home-coordinator');
const FILE = process.env.SETTINGS_FILE || join(HOME, 'settings.json');
const SECRETS = process.env.SECRETS_FILE || join(HOME, 'secrets.json');

async function readJson(path, fallback) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; } }
async function writeJson(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + '.tmp';
  await writeFile(tmp, JSON.stringify(data, null, 1));
  await rename(tmp, path);
}

// ---- checking what the browser sends ----------------------------------------------------------------------------
const ID = /^[a-z_]+\.[a-z0-9_]+$/;
const eid = (v) => (typeof v === 'string' && ID.test(v) ? v : null);
const ids = (v) => (Array.isArray(v) ? [...new Set(v.map(eid).filter(Boolean))].slice(0, 200) : []);
const text = (v, n = 60) => String(v ?? '').trim().slice(0, n);
const named = (v) => (Array.isArray(v) ? v.filter((p) => Array.isArray(p) && eid(p[0])).map(([id, name]) => [id, text(name) || id]).slice(0, 100) : []);
const FEATURES = ['house', 'calendar', 'music', 'recipes', 'lists', 'timers', 'lunches'];
const AREA = /^[a-z0-9_]+$/;

// The floor plan editor's drawing (web/plan.js): floors of rectangles on a 48 x 30 grid, one per HA area.
function cleanPlan(p) {
  if (!p || !Array.isArray(p.floors)) return null;
  const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  return { floors: p.floors.slice(0, 6).map((f, i) => ({
    id: /^[a-z0-9]{1,12}$/.test(f?.id) ? f.id : `f${i}`, name: text(f?.name, 30) || `Floor ${i + 1}`,
    // image: a picture of this floor loaded from a file (saved in floorplans/<id>.jpg), drawn under the rooms.
    // v changes on each load (cache-buster), ar = width / height, show = also on the House tab.
    image: f?.image && Number(f.image.v) > 0 && Number(f.image.ar) > 0
      ? { v: Math.round(Number(f.image.v)), ar: Math.max(0.1, Math.min(10, Number(f.image.ar))), show: f.image.show !== false } : null,
    // devices (0.11.10): icons placed on the plan, in grid units to a tenth.
    devices: (Array.isArray(f?.devices) ? f.devices : []).filter((d) => eid(d?.id)).slice(0, 300)
      .map((d) => ({ id: d.id, x: Math.max(0, Math.min(48, Math.round(Number(d.x) * 10 || 0) / 10)), y: Math.max(0, Math.min(30, Math.round(Number(d.y) * 10 || 0) / 10)) })),
    rooms: (Array.isArray(f?.rooms) ? f.rooms : []).filter((r) => typeof r?.area === 'string' && AREA.test(r.area)).slice(0, 60)
      .map((r) => { const x = n(r.x, 0, 47), y = n(r.y, 0, 29); return { area: r.area, x, y, w: n(r.w, 1, 48 - x), h: n(r.h, 1, 30 - y) }; }),
  })) };
}

export function clean(s) {
  s = s && typeof s === 'object' ? s : {};
  const f = s.features && typeof s.features === 'object' ? s.features : {};
  return {
    weather: eid(s.weather), inside: eid(s.inside),
    climates: ids(s.climates),
    speakers: named(s.speakers), mainSpeaker: eid(s.mainSpeaker), sonos: ids(s.sonos),
    locks: named(s.locks), garage: named(s.garage),
    grid: eid(s.grid), battery: eid(s.battery),
    groceries: eid(s.groceries), lists: s.lists === null || s.lists === undefined ? null : ids(s.lists),
    rooms: Array.isArray(s.rooms) ? s.rooms.filter((a) => typeof a === 'string' && AREA.test(a)).slice(0, 60) : [],
    houseView: ['map', 'plan'].includes(s.houseView) ? s.houseView : 'rooms',
    floorPlan: cleanPlan(s.floorPlan),
    features: Object.fromEntries(FEATURES.map((k) => [k, f[k] !== undefined ? !!f[k] : !['recipes', 'timers', 'lunches'].includes(k)])),
    timers: ids(s.timers).slice(0, 6),
    musicUser: text(s.musicUser, 80),
    cardsDir: text(s.cardsDir, 200),   // folder of your own House map cards (empty = the default under /share)
    idleSeconds: Math.min(3600, Math.max(30, Number(s.idleSeconds) || 120)),
  };
}

export async function load() { return readJson(FILE, null); }
export async function save(body) {
  const cur = (await load()) || {};
  const next = { settings: clean(body.settings), setupDone: body.setupDone !== undefined ? !!body.setupDone : !!cur.setupDone, savedAt: new Date().toISOString() };
  await writeJson(FILE, next);
  return next;
}

// ---- floor plan pictures (0.11.6) ---------------------------------------------------------------------------------
// The browser shrinks the picture (at most 2000 px across) and sends it as a JPEG or PNG data URL.
const PICS = () => join(dirname(FILE), 'floorplans');
const FLOOR = /^[a-z0-9]{1,12}$/;
export async function floorImage(id) {
  if (!FLOOR.test(id)) return null;
  for (const [ext, type] of [['jpg', 'image/jpeg'], ['png', 'image/png']]) {
    try { return { type, body: await readFile(join(PICS(), `${id}.${ext}`)) }; } catch {}
  }
  return null;
}
export async function saveFloorImage(id, data) {
  if (!FLOOR.test(String(id))) throw new Error('Unknown floor.');
  const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) throw new Error("That picture couldn't be read. Try a JPEG or PNG.");
  const body = Buffer.from(m[2], 'base64');
  if (body.length > 3_000_000) throw new Error('That picture is too big. Try a smaller one.');
  await mkdir(PICS(), { recursive: true });
  await removeFloorImage(id);
  const path = join(PICS(), `${id}.${m[1] === 'png' ? 'png' : 'jpg'}`);
  await writeFile(path + '.tmp', body);
  await rename(path + '.tmp', path);
}
export async function removeFloorImage(id) {
  if (!FLOOR.test(String(id))) return;
  for (const ext of ['jpg', 'png']) await unlink(join(PICS(), `${id}.${ext}`)).catch(() => {});
}

// ---- the Recipes key ----------------------------------------------------------------------------------------------
export const PROVIDERS = { anthropic: 'Claude (Anthropic)', openai: 'ChatGPT (OpenAI)', google: 'Gemini (Google)' };
// The key in use: one pasted on the Recipes card wins; else the app's Configuration option / ANTHROPIC_API_KEY.
export async function recipesKey() {
  const s = await readJson(SECRETS, {});
  if (s.recipes?.key && PROVIDERS[s.recipes.provider]) return { provider: s.recipes.provider, key: s.recipes.key, from: 'card' };
  if (process.env.ANTHROPIC_API_KEY) return { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY, from: 'config' };
  return null;
}
export async function recipesKeyInfo() {
  const k = await recipesKey();
  return k ? { provider: k.provider, last4: k.key.slice(-4), from: k.from } : null;
}
export async function setRecipesKey(provider, key, test) {
  provider = String(provider || '');
  key = String(key || '').trim();
  if (!PROVIDERS[provider]) throw new Error('Pick a provider.');
  if (key.length < 20 || key.length > 400 || /\s/.test(key)) throw new Error("That doesn't look like an API key. Copy the whole key and paste it again.");
  await test(provider, key);                          // throws with a plain reason when the key doesn't work
  const s = await readJson(SECRETS, {});
  await writeJson(SECRETS, { ...s, recipes: { provider, key, savedAt: new Date().toISOString() } });
}
export async function removeRecipesKey() {
  const s = await readJson(SECRETS, {});
  delete s.recipes;
  await writeJson(SECRETS, s);
}
