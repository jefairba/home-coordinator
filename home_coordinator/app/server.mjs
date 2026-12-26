// The hub server. It serves the web app and keeps the Home Assistant token on the server side:
//   /            the app (app/web)
//   /src/...     optional House map cards: from the custom cards folder (Settings > Rooms), else src/ when the build includes them
//   /cards-info  the custom cards folder and the .js files found in it: { dir, defaultDir, exists, error, files:[{name,v,size}] }
//   /ha          a WebSocket to HA. The server signs in to HA itself; the browser never sees the token.
//   /api/...     HA's own image paths (album art, camera stills), fetched with the token. GET only.
//   /cal         the family calendar from the hub's own calendar feeds: ?from=YYYY-MM-DD&to=YYYY-MM-DD
//   /family      the hub's profiles, calendars and hot lunches (family.mjs): GET, /family/preview?id=,
//                and POST /family/{profile,profile-move,profile-delete,calendar,calendar-delete}.
//                Calendar links stay on the server and are never sent to the browser.
//   /lunches     hot lunches: GET ?from=&to=, POST /lunches/set {lunches:[{kid,date,dish}]}, /lunches/clear {kid,dates}
//   /settings    what this house's hub shows, and the Recipes key card (settings.mjs): GET, POST /settings,
//                /settings/recipes-key, /settings/recipes-key-remove, /settings/floor-image (floor plan pictures)
//   /recipes     the recipe box (GET), /recipes/chat, /recipes/ask, /recipes/save, /recipes/delete (POST): see recipes.mjs
// Settings come from the environment: HA_URL, HA_TOKEN, PORT, ANTHROPIC_API_KEY (recipes), and DEV=1 to serve
// dev/snapshot.json and a sample calendar for the offline preview.
//
// As a Home Assistant app (ha-app/, options.mjs): HA access comes from the Supervisor (no HA_TOKEN), the sidebar panel
// is served on INGRESS_PORT to HA's ingress proxy only, and the tablet page on PORT needs pairing (pairing.mjs).
// Every path the web app asks for is relative, so it works under the ingress prefix as well as at /.
import { IN_HA_APP } from './options.mjs';
import http from 'node:http';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import * as fam from './family.mjs';
import { sampleCalendar } from './dev-calendar.mjs';
import { devFamily } from './dev-family.mjs';
import { askRecipe, chatRecipe, listRecipes, saveRecipe, deleteRecipe, recipesConfigured, testKey, forgetKey } from './recipes.mjs';
import * as settings from './settings.mjs';
import { SAMPLE_RECIPE, sampleChat } from './dev-recipe.mjs';
import * as pairing from './pairing.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB = join(HERE, 'web');
const SRC = join(ROOT, 'src');
// Your own House map cards (house-os-card.js, house-os-power-card.js and any other .js card), kept in a folder outside
// the app so a house's drawing never has to be in the app's code. The folder is a setting (Settings > Rooms, "Custom
// cards folder"); empty means the default below. In the HA app it must be under /share, the only folder the app can
// see. The files are read on every page load, so editing one needs no update and no restart.
const DEFAULT_CARDS = process.env.CARDS_DIR || (IN_HA_APP ? '/share/home-coordinator/cards' : '');
const CARD_NAME = /^[\w.-]+\.js$/;
const CARD_MAX = 2_000_000;
async function cardsDir() {
  const asked = String((await settings.load())?.settings?.cardsDir || '').trim();
  const dir = asked ? resolve(asked) : DEFAULT_CARDS ? resolve(DEFAULT_CARDS) : '';
  if (!dir) return { dir: '', error: '' };
  if (IN_HA_APP && dir !== '/share' && !dir.startsWith('/share/')) return { dir, error: 'The folder has to be inside /share, the only place this app can see.' };
  try {
    const real = await realpath(dir);
    if (IN_HA_APP && real !== '/share' && !real.startsWith('/share/')) return { dir, error: 'The folder has to be inside /share, the only place this app can see.' };
    return { dir, real, error: '' };
  } catch { return { dir, real: '', error: '' }; }   // not there (yet): nothing to load, not an error
}
// One card file: a plain *.js name, a regular file, not too big, and (after links are followed) still inside the folder.
async function cardFile(c, name) {
  if (!c.real || !CARD_NAME.test(name)) return null;
  try {
    const real = await realpath(join(c.real, name));
    if (!real.startsWith(c.real + sep)) return null;
    const st = await stat(real);
    return st.isFile() && st.size <= CARD_MAX ? { path: real, st } : null;
  } catch { return null; }
}
async function cardsInfo() {
  const c = await cardsDir();
  const files = [];
  if (c.real && !c.error) {
    let names = [];
    try { names = (await readdir(c.real)).filter((n) => CARD_NAME.test(n)).sort().slice(0, 50); } catch {}
    for (const n of names) { const f = await cardFile(c, n); if (f) files.push({ name: n, v: Math.round(f.st.mtimeMs), size: f.st.size }); }
  }
  return { dir: c.dir, defaultDir: DEFAULT_CARDS, exists: !!c.real, error: c.error, files };
}
const DEV = join(ROOT, 'dev');
const PORT = Number(process.env.PORT || 8787);
const HA_URL = IN_HA_APP ? 'http://supervisor/core' : (process.env.HA_URL || 'http://homeassistant.local:8123').replace(/\/$/, '');
const HA_TOKEN = IN_HA_APP ? process.env.SUPERVISOR_TOKEN : (process.env.HA_TOKEN || '');
const HA_WS = IN_HA_APP ? 'ws://supervisor/core/websocket' : HA_URL.replace(/^http/, 'ws') + '/api/websocket';
// The HA sidebar panel (ingress). HA's proxy is the only caller; it has already signed the person in.
const INGRESS_PORT = Number(process.env.INGRESS_PORT || (IN_HA_APP ? 8099 : 0));
const INGRESS_PROXY_IP = process.env.INGRESS_PROXY_IP || '172.30.32.2';   // the Supervisor's ingress proxy
const fromIngress = (req) => (req.socket.remoteAddress || '').replace(/^::ffff:/, '') === INGRESS_PROXY_IP;
// Tablets on the home network pair once (pairing.mjs). On by default in the HA app; PAIRING=1 turns it on elsewhere.
const PAIRING = process.env.PAIRING === '1' || (IN_HA_APP && process.env.PAIRING !== '0');
const DEV_MODE = process.env.DEV === '1';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json' };

// Serve a file from one folder only: no '..' escapes.
async function sendFile(res, base, rel) {
  const path = normalize(join(base, rel));
  if (path !== base && !path.startsWith(base + sep)) return send(res, 403, 'forbidden');
  try {
    const st = await stat(path);
    if (!st.isFile()) return send(res, 404, 'not found');
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(await readFile(path));
  } catch { send(res, 404, 'not found'); }
}
function send(res, code, text) { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(text); }

// HA's image endpoints (media_player_proxy, camera_proxy) need the token; the browser asks us instead.
async function proxyImage(req, res, path) {
  if (!/^\/api\/(media_player_proxy|camera_proxy|image_proxy)\//.test(path)) return send(res, 404, 'not found');
  try {
    const r = await fetch(HA_URL + req.url, { headers: { authorization: `Bearer ${HA_TOKEN}` } });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'max-age=60' });
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch { send(res, 502, 'HA unreachable'); }
}

function json(res, code, data) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); }
const DAY = /^\d{4}-\d{2}-\d{2}$/;
async function calRoute(req, res, url) {
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');
  if (!DAY.test(from || '') || !DAY.test(to || '')) return json(res, 400, { error: 'from and to are YYYY-MM-DD' });
  try { json(res, 200, await calFor(from, to, DEV_MODE && url.searchParams.has('sample'))); }
  catch (e) { json(res, 200, { status: { state: 'error', message: String(e.message || e).slice(0, 300) } }); }
}
// The hub's own calendars; the offline preview (DEV=1, ?sample) shows a made-up week instead.
async function calFor(from, to, sample) {
  await fam.family();
  if (!sample) return fam.nativeCalendar(from, to);
  const data = sampleCalendar();
  if (data.categories) data.lunches = fam.lunchesBetween(from, to);
  return data;
}
async function readJson(req, max) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > max) throw new Error('too long'); }
  return JSON.parse(body || '{}');
}
async function recipeRoute(req, res, path) {
  try {
    if (req.method === 'GET') return json(res, 200, { recipes: await listRecipes(), canAsk: (await recipesConfigured()) || DEV_MODE });
    const body = await readJson(req, 200000);
    if (path === '/recipes/chat') {
      if (DEV_MODE && !(await recipesConfigured())) { await new Promise((r) => setTimeout(r, 700)); return json(res, 200, { reply: sampleChat(body.turns) }); }
      return json(res, 200, { reply: await chatRecipe(body.turns) });
    }
    if (path === '/recipes/ask') {
      if (DEV_MODE && !(await recipesConfigured())) { await new Promise((r) => setTimeout(r, 1200)); return json(res, 200, { recipe: { ...SAMPLE_RECIPE, ask: String(body.ask || ''), made: new Date().toISOString() } }); }
      return json(res, 200, { recipe: await askRecipe(String(body.ask || '').trim()) });
    }
    if (path === '/recipes/save') return json(res, 200, { recipe: await saveRecipe(body.recipe) });
    if (path === '/recipes/delete') { await deleteRecipe(String(body.id || '')); return json(res, 200, { ok: true }); }
    return send(res, 404, 'not found');
  } catch (e) { json(res, 200, { error: String(e.message || e).slice(0, 300) }); }
}

// The hub's own family calendar and hot lunches (family.mjs). Writes need a JSON body, so another web page
// can't post here from a browser on the home network (a cross-site JSON post needs a preflight we never answer).
async function familyRoute(req, res, url, path) {
  try {
    if (req.method === 'GET') {
      if (path === '/family') { await firstImport(); return json(res, 200, await fam.publicFamily()); }
      if (path === '/family/preview') return json(res, 200, await fam.preview(url.searchParams.get('id') || ''));
      if (path === '/lunches') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        if (!DAY.test(from || '') || !DAY.test(to || '')) return json(res, 400, { error: 'from and to are YYYY-MM-DD' });
        return json(res, 200, { lunches: await fam.listLunches(from, to) });
      }
      return send(res, 404, 'not found');
    }
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only');
    const b = await readJson(req, 50000);
    switch (path) {
      case '/family/profile': return json(res, 200, { ok: true, profile: await fam.saveProfile(b) });
      case '/family/profile-move': await fam.moveProfile(String(b.id), Number(b.dir)); return json(res, 200, { ok: true });
      case '/family/profile-delete': await fam.deleteProfile(String(b.id)); return json(res, 200, { ok: true });
      case '/family/calendar': return json(res, 200, { ok: true, id: await fam.saveCalendar(b) });
      case '/family/calendar-delete': await fam.deleteCalendar(String(b.id)); return json(res, 200, { ok: true });
      case '/lunches/set': return json(res, 200, { ok: true, set: await fam.setLunches(b.lunches) });
      case '/lunches/clear': return json(res, 200, { ok: true, cleared: await fam.clearLunches(b.kid, b.dates) });
    }
    return send(res, 404, 'not found');
  } catch (e) { json(res, 200, { ok: false, error: String(e.message || e).slice(0, 300) }); }
}
// The offline preview starts from a made-up family the first time Family settings opens.
let triedImport = false;
async function firstImport() {
  if (!DEV_MODE || triedImport) return;
  triedImport = true;
  const f = await fam.family();
  if (!f.profiles?.length) await devFamily(fam);
}

// Settings (settings.mjs, 0.10.0): what this house's hub shows, and the Recipes key (never sent back).
async function settingsRoute(req, res, path, ingress) {
  try {
    if (req.method === 'GET' && path === '/settings') {
      const cur = await settings.load();
      // musicUser/musicUsers: Music Assistant favorites are per user (0.9.7, 0.9.8 "Listening as"). The user typed in
      // Settings > Speakers wins over the app option and is the default; the option's extra users follow.
      const def = cur?.settings?.musicUser || process.env.MUSIC_USER || '';
      // 1.0.5: profiles that name a Music Assistant user are the "Listening as" buttons (musicWho: user, label, colour).
      const musicWho = await fam.musicProfiles().catch(() => []);
      const musicUsers = [...new Set([def, ...musicWho.map((m) => m.user), ...(process.env.MUSIC_USERS || '').split(',')].map((u) => u.trim()).filter(Boolean))];
      return json(res, 200, { settings: cur?.settings || null, setupDone: !!cur?.setupDone, musicUser: def || musicUsers[0] || '', musicUsers, musicWho, recipes: await settings.recipesKeyInfo(),
        providers: settings.PROVIDERS, ingress, inHaApp: IN_HA_APP });
    }
    if (req.method === 'GET' && path.startsWith('/settings/floor-image/')) {
      const img = await settings.floorImage(path.slice('/settings/floor-image/'.length));
      if (!img) return send(res, 404, 'not found');
      res.writeHead(200, { 'content-type': img.type, 'cache-control': 'max-age=31536000' });   // the URL carries ?v=
      return res.end(img.body);
    }
    if (req.method !== 'POST') return send(res, 405, 'POST only');
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only');
    const b = await readJson(req, path === '/settings/floor-image' ? 4_500_000 : 100000);
    if (path === '/settings/floor-image') { await settings.saveFloorImage(b.id, b.data); return json(res, 200, { ok: true }); }
    if (path === '/settings/floor-image-remove') { await settings.removeFloorImage(String(b.id || '')); return json(res, 200, { ok: true }); }
    if (path === '/settings') return json(res, 200, { ok: true, ...(await settings.save(b)) });
    if (path === '/settings/recipes-key') {
      if (DEV_MODE && b.key === 'sk-dev-test-key-0000000000000000') await settings.setRecipesKey(b.provider, b.key, async () => {});
      else await settings.setRecipesKey(b.provider, b.key, testKey);
      forgetKey();
      return json(res, 200, { ok: true, recipes: await settings.recipesKeyInfo() });
    }
    if (path === '/settings/recipes-key-remove') { await settings.removeRecipesKey(); forgetKey(); return json(res, 200, { ok: true, recipes: await settings.recipesKeyInfo() }); }
    return send(res, 404, 'not found');
  } catch (e) { json(res, 200, { ok: false, error: String(e.message || e).slice(0, 300) }); }
}

// Pairing routes on the tablet port: the pairing page and its POST are the only things an unpaired browser gets.
async function pairGate(req, res, path) {
  if (path === '/pair' && req.method === 'POST') {
    let b = {};
    try { b = await readJson(req, 500); } catch { return send(res, 400, 'bad request'); }
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only');
    const r = await pairing.pair(b.code, b.name);
    if (r.ok) res.setHeader('set-cookie', r.cookie);
    return json(res, 200, { ok: r.ok, error: r.error });
  }
  if (await pairing.tabletFor(req)) return false;                  // paired: carry on
  if (path === '/health') return false;
  if (req.method === 'GET' && (path === '/' || path === '/pair' || path === '/pair.html')) return sendFile(res, WEB, 'pair.html');
  if (req.method === 'GET' && /^\/(theme\.css|icon-180\.png|manifest\.webmanifest)$/.test(path)) return false;
  return send(res, 401, 'pair this tablet first');
}
// The Tablets page, sidebar only: shows the pairing code and the paired tablets, and forgets one.
// The address a tablet should open: the host of HA's internal URL when it's an IP address (homeassistant.local
// often doesn't resolve on iPads and Android), else ''. Settings > System > Network shows it either way.
let lanHostP = null;
function lanHost() {
  return (lanHostP ||= fetch(HA_URL + '/api/config', { headers: { authorization: `Bearer ${HA_TOKEN}` }, signal: AbortSignal.timeout(5000) })
    .then((r) => r.json()).then((c) => { const h = c.internal_url ? new URL(c.internal_url).hostname : ''; return /^\d+\.\d+\.\d+\.\d+$/.test(h) ? h : ''; })
    .catch(() => { lanHostP = null; return ''; }));
}
async function tabletsRoute(req, res, path) {
  if (req.method === 'GET') return json(res, 200, { ...(await pairing.overview()), pairing: PAIRING, port: PORT, host: await lanHost() });
  if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only');
  const b = await readJson(req, 500).catch(() => ({}));
  if (path === '/tablets/forget') { await pairing.forget(String(b.id || '')); return json(res, 200, { ok: true }); }
  if (path === '/tablets/new-code') { pairing.rotate(); return json(res, 200, { ok: true }); }
  return send(res, 404, 'not found');
}

async function handle(req, res, ingress) {
  const url = new URL(req.url, 'http://x');
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'bad request'); }
  if (ingress && !fromIngress(req)) return send(res, 403, 'forbidden');
  if (!ingress && PAIRING && (await pairGate(req, res, path)) !== false) return;
  if (path === '/tablets' || path.startsWith('/tablets/')) return ingress || !PAIRING ? tabletsRoute(req, res, path) : send(res, 403, 'open the Tablets page from Home Coordinator in the Home Assistant sidebar');
  if (path === '/settings' || path.startsWith('/settings/')) return settingsRoute(req, res, path, ingress);
  if (path === '/recipes' || (req.method === 'POST' && path.startsWith('/recipes/'))) return recipeRoute(req, res, path);
  if (path === '/family' || path.startsWith('/family/') || path === '/lunches' || path.startsWith('/lunches/')) return familyRoute(req, res, url, path);
  if (req.method !== 'GET') return send(res, 405, 'GET only');
  if (path === '/health') return send(res, 200, 'ok');
  if (path === '/cal') return calRoute(req, res, url);
  if (path.startsWith('/api/')) return proxyImage(req, res, path);
  if (path === '/cards-info') return json(res, 200, await cardsInfo());
  if (path.startsWith('/src/')) {
    const name = path.slice(5), f = await cardFile(await cardsDir(), name);
    if (f) { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(await readFile(f.path)); }
    return sendFile(res, SRC, name);
  }
  if (DEV_MODE && path.startsWith('/dev-ics/')) { const { devIcs } = await import('./dev-family.mjs'); res.writeHead(200, { 'content-type': 'text/calendar' }); return res.end(devIcs(path.slice(9))); }
  if (path.startsWith('/dev/')) return DEV_MODE ? sendFile(res, DEV, path.slice(5)) : send(res, 404, 'not found');
  return sendFile(res, WEB, path === '/' ? 'index.html' : path.slice(1));
}
const server = http.createServer((req, res) => handle(req, res, false).catch((e) => send(res, 500, String(e.message || e))));
const ingressServer = INGRESS_PORT ? http.createServer((req, res) => handle(req, res, true).catch((e) => send(res, 500, String(e.message || e)))) : null;

// One HA connection per open browser. HA's auth handshake happens here; after it, messages pass through
// both ways untouched, so the browser speaks HA's normal WebSocket API (get_states, subscribe_events, ...).
// The tablet port only upgrades paired browsers; the ingress port only HA's proxy.
const wss = new WebSocketServer({ noServer: true });
function upgrade(ingress) {
  return async (req, socket, head) => {
    const path = new URL(req.url, 'http://x').pathname;
    const allowed = path === '/ha' && (ingress ? fromIngress(req) : (!PAIRING || await pairing.tabletFor(req)));
    if (!allowed) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
    wss.handleUpgrade(req, socket, head, (client) => wss.emit('connection', client, req));
  };
}
server.on('upgrade', upgrade(false));
ingressServer?.on('upgrade', upgrade(true));
// 1.0.7: an iPad that went to sleep never says goodbye, so its socket (and the Home Assistant connection behind it,
// which keeps sending every state change into the void) lived on until the network gave up. Ping each browser every
// 30 seconds and drop the ones that don't answer.
setInterval(() => {
  for (const c of wss.clients) {
    if (c.alive === false) { c.terminate(); continue; }
    c.alive = false; try { c.ping(); } catch {}
  }
}, 30000).unref();
wss.on('connection', (client) => {
  client.alive = true; client.on('pong', () => { client.alive = true; });
  const ha = new WebSocket(HA_WS);
  let ready = false;
  const queue = [];
  ha.on('message', (buf) => {
    const msg = JSON.parse(buf.toString());
    if (!ready) {
      if (msg.type === 'auth_required') return ha.send(JSON.stringify({ type: 'auth', access_token: HA_TOKEN }));
      if (msg.type === 'auth_ok') {
        ready = true;
        client.send(JSON.stringify({ type: 'ready', ha_version: msg.ha_version }));
        while (queue.length) ha.send(queue.shift());
        return;
      }
      if (msg.type === 'auth_invalid') { client.send(JSON.stringify({ type: 'error', message: 'HA token rejected' })); return client.close(); }
    }
    if (client.readyState === WebSocket.OPEN) client.send(buf.toString());
  });
  client.on('message', (buf) => { const s = buf.toString(); ready ? ha.send(s) : queue.push(s); });
  const closeBoth = () => { try { ha.close(); } catch {} try { client.close(); } catch {} };
  ha.on('close', closeBoth); ha.on('error', closeBoth);
  client.on('close', closeBoth); client.on('error', closeBoth);
});

server.listen(PORT, () => console.log(`hub on :${PORT} → ${HA_URL}${DEV_MODE ? ' (dev)' : ''}${PAIRING ? ' (tablets pair first)' : ''}${HA_TOKEN ? '' : ' (no HA_TOKEN: live data off)'}`));
ingressServer?.listen(INGRESS_PORT, () => console.log(`sidebar panel (ingress) on :${INGRESS_PORT}`));
