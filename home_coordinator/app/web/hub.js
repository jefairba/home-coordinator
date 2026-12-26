// The hub's web app: Today (clock, weather, the day's events and hot lunch, House, timers, groceries, kitchen
// speaker), Calendar (a week, filtered by person), House (room cards, a floor plan, or an optional 3D map card),
// Music (every speaker, Music Assistant search and favorites, Sonos grouping), Lists (every HA to-do list,
// groceries by aisle), Timers, Recipes (a cookbook an AI writes, with a recipe box) and Settings.
import { HA, toSecs, fromSecs } from './ha.js';
import { CONFIG as C } from './config.js';
import { setupModule } from './setup.js';

const VERSION = '1.0.7';
const W = 1080, H = 810;
const TABS = [['today', '☀︎', 'Today'], ['house', '⌂', 'House'], ['calendar', '▦', 'Calendar'], ['music', '♫', 'Music'],
  ['recipes', '❦', 'Recipes'], ['lists', '✓', 'Lists'], ['timers', '◷', 'Timers'], ['settings', '⚙', 'Settings']];
// Which rail tabs show (0.10.0): the Features section of Settings switches them.
const tabOn = (k) => k === 'today' || k === 'settings' || (k === 'timers' ? C.showTimers : C.features[k] !== false);
const LATER = {
};
// Media buttons are drawn as SVG (0.9.13): iPadOS shows ⏮ ⏯ ⏭ as colour emoji, macOS as plain symbols.
const svgI = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" style="vertical-align:middle">${d}</svg>`;
const ICON = {
  media_previous_track: svgI('<rect x="4" y="5" width="2.5" height="14" rx="1"/><path d="M20 5.5v13a.8.8 0 0 1-1.2.7L8.5 12.7a.8.8 0 0 1 0-1.4L18.8 4.8a.8.8 0 0 1 1.2.7z"/>'),
  media_play_pause: svgI('<path d="M3 5.5v13a.8.8 0 0 0 1.2.7l10-6.5a.8.8 0 0 0 0-1.4l-10-6.5A.8.8 0 0 0 3 5.5z"/><rect x="16" y="5" width="2.5" height="14" rx="1"/><rect x="20" y="5" width="2.5" height="14" rx="1"/>'),
  media_next_track: svgI('<rect x="17.5" y="5" width="2.5" height="14" rx="1"/><path d="M4 5.5v13a.8.8 0 0 0 1.2.7l10.3-6.5a.8.8 0 0 0 0-1.4L5.2 4.8A.8.8 0 0 0 4 5.5z"/>'),
};
const WEATHER_WORDS = { sunny: 'Sunny', 'clear-night': 'Clear', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog',
  rainy: 'Rain', pouring: 'Heavy rain', snowy: 'Snow', 'snowy-rainy': 'Sleet', hail: 'Hail', lightning: 'Storms',
  'lightning-rainy': 'Storms', windy: 'Windy', 'windy-variant': 'Windy', exceptional: 'Unusual weather' };

const ha = new HA();
const stage = document.getElementById('stage');
let tab = 'today';
let lastTouch = Date.now();
let groceries = [];
let forecast = null;          // today's high/low from weather.get_forecasts
let sheet = null;             // an open dialog: { kind: 'timer' | 'grocery' }
let houseCard = null;
let houseView = 'map';   // the House tab shows the map, or the Power diagram (from Today's Power row)
let powerCard = null;
let cardsReady = false;       // the optional House map cards (src/) have loaded
// A problem the page can't get past is shown on screen, since a wall tablet has no console to look at (0.9.11).
function showProblem(text) {
  let el = document.getElementById('problem');
  if (!el) { el = Object.assign(document.createElement('div'), { id: 'problem' }); el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;max-width:70vw;padding:8px 12px;border-radius:10px;background:#7a1f1fe6;color:#fff;font:14px -apple-system,sans-serif'; document.body.appendChild(el); }
  el.textContent = text;
}
addEventListener('error', (e) => showProblem(`Home Coordinator hit an error: ${e.message}`));
function powerOs() { if (!powerCard && customElements.get('house-os-power-card')) { powerCard = document.createElement('house-os-power-card'); powerCard.setConfig({}); } return powerCard; }
function houseOs() { if (!houseCard && customElements.get('house-os-card')) { houseCard = document.createElement('house-os-card'); houseCard.setConfig({}); } return houseCard; }
const rec = { box: null, canAsk: true, view: 'home', cur: null, step: 0, have: new Set(), msg: '', busy: false, chat: [] };   // chat: the talk before a recipe
const music = { sel: null, favs: null, favsFor: null };   // sel: the speaker the big card controls
const lists = { sel: null, items: {}, byAisle: true };   // sel: the open list's entity id; items: entity id -> items
const cal = { weeks: {}, offset: 0, only: null, codeMsg: '' };   // weeks: from-date -> /cal answer; only: the checked category ids (a Set, maybe empty), or null for Everyone
// The profile checkboxes are kept on the tablet (localStorage), so Today and Calendar share them and they survive a reload.
const CAL_ONLY_KEY = 'hub-cal-only';
try { const v = JSON.parse(localStorage.getItem(CAL_ONLY_KEY)); if (Array.isArray(v)) cal.only = new Set(v.map(String)); } catch (e) { /* none saved */ }
function saveCalOnly() { try { cal.only ? localStorage.setItem(CAL_ONLY_KEY, JSON.stringify([...cal.only])) : localStorage.removeItem(CAL_ONLY_KEY); } catch (e) { /* private mode */ } }
// Is anyone in `who` turned on in the calendar's person filter? (several people can be on at once, v0.5.2)
const shown = (who) => !cal.only || who.some((id) => cal.only.has(String(id)));

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const st = (id) => ha.states[id];
const ok = (s) => s && s.state !== 'unavailable' && s.state !== 'unknown';

// ---- time of day (same rule as the Hub) ------------------------------------------------------------------------
function phase() {
  const sun = st('sun.sun');
  if (!sun) { const h = new Date().getHours() + new Date().getMinutes() / 60; return h >= 6 && h < 8 ? 'dawn' : h >= 8 && h < 17.25 ? 'day' : h >= 17.25 && h < 19.5 ? 'dusk' : 'night'; }
  const e = sun.attributes.elevation;
  return e > 8 ? 'day' : e < -6 ? 'night' : sun.attributes.rising ? 'dawn' : 'dusk';
}

// ---- fit the 1080 × 810 stage to the screen (a common 4:3 tablet in landscape) ------------------------------
function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  stage.style.transform = `translate(${(innerWidth - W * s) / 2}px,${(innerHeight - H * s) / 2}px) scale(${s})`;
}
addEventListener('resize', fit);

// ---- header -------------------------------------------------------------------------------------------------
function clock() { return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, ''); }
function weatherText() {
  const w = st(C.weather);
  if (!ok(w)) return '';
  const t = typeof w.attributes.temperature === 'number' ? `${Math.round(w.attributes.temperature)}° ` : '';
  const hl = forecast ? (phase() === 'day' || phase() === 'dawn' ? ` · high ${Math.round(forecast.temperature)}°` : forecast.templow != null ? ` · low ${Math.round(forecast.templow)}°` : '') : '';
  return `${t}${WEATHER_WORDS[w.state] || w.state}${hl}`;
}
function insideText() {
  const s = st(C.inside);
  return s && typeof s.attributes.current_temperature === 'number' ? `Inside ${Math.round(s.attributes.current_temperature)}°` : '';
}
function header(title, sub) {
  // Tab pages show the clock and the tab's name only (0.9.2: the little descriptions beside the name are gone).
  if (title) return `<div class="head"><span class="clock sm">${clock()}</span><span class="date">${esc(title)}</span><span class="wx"></span></div>`;
  const d = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  return `<div class="head"><span class="clock">${clock()}</span><span class="date">${d}</span><span class="wx">${esc(weatherText())}</span><span class="wx" style="margin-left:auto">${insideText()}</span></div>`;
}

// ---- Today: the House rows ---------------------------------------------------------------------------------
function speakerName(id) { const s = C.speakers.find(([e]) => e === id); return s ? s[1] : String(st(id)?.attributes.friendly_name || id).trim(); }
const spkName = (id) => (speakerList().find(([e]) => e === id) || [])[1] || speakerName(id);
function houseRows() {
  const rows = [];
  const playing = C.speakers.map(([id]) => id).filter((id) => st(id)?.state === 'playing');
  if (C.speakers.length) rows.push(['Music & TV', playing.length ? `${esc(speakerName(playing[0]))}${playing.length > 1 ? ` +${playing.length - 1}` : ''} ▶\uFE0E` : 'Nothing playing', '', 'music']);
  const temps = C.climates.map((id) => st(id)).filter((s) => s && s.state !== 'off' && typeof s.attributes.current_temperature === 'number').map((s) => Math.round(s.attributes.current_temperature));
  if (temps.length) rows.push(['Climate', temps.length ? (Math.min(...temps) === Math.max(...temps) ? `${temps[0]}°` : `${Math.min(...temps)}–${Math.max(...temps)}°`) : '—', '', 'climate']);
  const outage = st(C.grid)?.state === 'on';
  const bat = st(C.battery);
  if (C.grid || C.battery) rows.push(['Power', `${outage ? 'On battery' : 'Grid'}${ok(bat) ? ` · backup ${Math.round(Number(bat.state))}%` : ''}`, outage ? 'warn' : '', 'power']);
  // Lights: real bulbs only (HA light groups carry an entity_id list), counted by the room they're in.
  const lit = Object.values(ha.states).filter((s) => s.entity_id.startsWith('light.') && s.state === 'on' && !Array.isArray(s.attributes.entity_id));
  const areas = new Set(lit.map((s) => { const e = ha.entities[s.entity_id]; return e && (e.area_id || ha.devices[e.device_id]?.area_id); }).filter(Boolean));
  rows.push(['Lights', lit.length ? (areas.size ? `${areas.size} room${areas.size > 1 ? 's' : ''} on` : `${lit.length} on`) : 'All off', lit.length ? 'amb' : '', 'lights']);
  const issues = [];
  for (const [id, name] of C.locks) { const s = st(id); if (ok(s) && s.state !== 'locked') issues.push(`${name} ${s.state}`); }
  for (const [id, name] of C.garage) { const g = st(id)?.state; if (g === 'on' || g === 'open' || g === 'opening') issues.push(`${name} open`); }
  if (C.locks.length || C.garage.length) rows.push(['Doors', issues.length ? esc(issues[0]) + (issues.length > 1 ? ` +${issues.length - 1}` : '') : C.locks.length ? 'All locked' : 'All closed', issues.length ? 'warn' : '', 'doors']);
  return rows;
}

// ---- Today: timers -----------------------------------------------------------------------------------------
function timerLeft(s) {
  if (s.state === 'active' && s.attributes.finishes_at) return Math.max(0, Math.round((Date.parse(s.attributes.finishes_at) - Date.now()) / 1000));
  if (s.state === 'paused' && s.attributes.remaining) return toSecs(s.attributes.remaining);
  return 0;
}
const mmss = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
function timersCard() {
  const have = C.timers.map(st).filter(Boolean);
  const running = have.filter((s) => s.state !== 'idle').sort((a, b) => timerLeft(a) - timerLeft(b));
  const body = !have.length
    ? `<div class="muted" style="font-size:15px;line-height:1.4">The kitchen timers aren't set up in Home Assistant yet. Once they are, say “Hey Siri, kitchen timer”.</div>`
    : running.length
      ? running.map((s, i) => `<div class="tm ${i === 0 ? 'big' : ''}"><span>${esc(timerLabel(s))}${s.state === 'paused' ? ' (paused)' : ''}</span><span>${mmss(timerLeft(s))}<span class="x" data-act="timer-cancel" data-id="${s.entity_id}">✕</span></span></div>`).join('')
      : `<div class="muted" style="font-size:17px">No timers running</div><div class="muted" style="font-size:15px;margin-top:6px">“Hey Siri, kitchen timer”</div>`;
  const add = running.length ? ['+1 min', 60, '+5', 300, '+10', 600] : [];
  const btns = [];
  for (let i = 0; i < add.length; i += 2) btns.push(`<button class="pill" data-act="timer-add" data-secs="${add[i + 1]}">${add[i]}</button>`);
  if (have.length) btns.push(`<button class="pill" data-act="timer-new">＋ New</button>`);
  return `<div class="card timer" style="flex:1"><h3>Timers</h3>${body}<div class="btns">${btns.join('')}</div></div>`;
}
// A running timer's name ("Pasta") is in its input_text helper. Since 0.10.0 the hub starts timers itself (the first idle
// one, with its label), so a house needs only the helpers that Settings > Features > Kitchen timers creates.
const labelOf = (t) => t.replace('timer.', 'input_text.') + '_name';
function setTimerLabel(t, label) { if (st(labelOf(t))) ha.callService('input_text', 'set_value', { entity_id: labelOf(t), value: label.slice(0, 40) }); }
function startTimer(minutes, label) {
  const free = C.timers.find((t) => st(t)?.state === 'idle') || C.timers.find((t) => st(t));
  if (!free) return;
  setTimerLabel(free, label || 'Kitchen timer');
  ha.callService('timer', 'start', { entity_id: free, duration: fromSecs(minutes * 60) });
}
function timerLabel(s) { const n = st(s.entity_id.replace('timer.', 'input_text.') + '_name'); return ok(n) && n.state ? n.state : 'Timer'; }

// ---- Today: groceries and the kitchen speaker --------------------------------------------------------------
function groceriesCard() {
  if (!st(C.groceries)) return `<div class="card" style="flex:1"><h3>Groceries</h3><div class="muted" style="font-size:15px;line-height:1.4">Add a grocery list in Home Assistant (Google Tasks, Todoist, Reminders through the HA app, or a Local To-do list) and pick it as the groceries list.</div></div>`;
  const open = groceries.filter((i) => i.status === 'needs_action');
  const done = groceries.filter((i) => i.status === 'completed').slice(0, 2);
  const max = C.showTimers ? 9 : 14;
  const items = [...open.slice(0, max), ...done].map((i) => `<div class="gi ${i.status === 'completed' ? 'done' : ''}" data-act="grocery-toggle" data-uid="${esc(i.uid)}"><span class="cb"></span>${esc(i.summary)}</div>`).join('');
  const more = open.length > max ? `<div class="muted" style="font-size:14px">+${open.length - max} more</div>` : '';
  return `<div class="card" style="flex:1;overflow:hidden"><h3>Groceries</h3>${items || '<div class="muted">Nothing on the list</div>'}${more}<div class="btns"><button class="pill" data-act="grocery-new">＋ Add item</button></div></div>`;
}
function speakerCard() {
  const s = st(C.kitchenSpeaker);
  if (!s) return '';
  const a = s.attributes;
  const playing = s.state === 'playing' || s.state === 'paused';
  const title = playing ? (a.media_playlist || a.media_title || 'Playing') : 'Nothing playing';
  const sub = playing ? [a.media_playlist ? a.media_title : a.media_artist, a.app_name].filter(Boolean).join(' · ') : 'Pick something in Music';
  const pic = (a.entity_picture_local && location.protocol === 'https:') ? a.entity_picture_local : a.entity_picture;
  const art = pic ? ` style="background-image:url('${esc(pic)}')"` : '';
  const vol = typeof a.volume_level === 'number' ? ` · volume ${Math.round(a.volume_level * 100)}` : '';
  return `<div class="card"><h3>${esc(speakerName(C.kitchenSpeaker))}</h3>
    <div class="np"><div class="art"${art}></div><div><b>${esc(title)}</b><span class="muted">${esc(sub)}${playing ? vol : ''}</span></div></div>
    <div class="ctl"><button class="pill" data-act="media" data-svc="media_previous_track">${ICON.media_previous_track}</button><button class="pill" data-act="media" data-svc="media_play_pause">${ICON.media_play_pause}</button><button class="pill" data-act="media" data-svc="media_next_track">${ICON.media_next_track}</button><button class="pill" data-act="vol" data-d="-0.05">−</button><button class="pill" data-act="vol" data-d="0.05">+</button></div></div>`;
}

function todayScreen() {
  // Each row opens its place on the House tab: the map's Lights, Climate, Doors or Music & TV view, or the Power diagram.
  const rows = houseRows().map(([k, v, cls, go]) => `<div class="row go ${cls}" data-act="house-go" data-go="${go}"><span>${k}</span><span>${v} <b class="chev">›</b></span></div>`).join('');
  // The same scenes as the House tab's main screen: HA's "Favorite" label, else its 4 defaults (one source: the map card).
  const scenes = setup.favoriteScenes().map((x) => `<button class="pill" data-act="scene" data-id="${x.eid}">${esc(x.name)}</button>`).join('');
  return `${header()}
  <div class="today">
    <div class="card" style="overflow:hidden">${todayColumn()}</div>
    <div class="col">
      <div class="card"><h3>House</h3>${rows}<div class="btns">${scenes}${C.locks.length ? '<button class="pill" data-act="lock-all">Lock all</button>' : ''}</div></div>
      ${C.showTimers ? timersCard() : speakerCard()}
    </div>
    <div class="col">${groceriesCard()}${C.showTimers ? speakerCard() : ''}</div>
  </div>`;
}


// ---- Recipes: a cookbook Claude writes. Ask on the left page; the right page is the recipe box. A recipe is an
// overview page (ingredients you tick off when you have them) and one card per step, flipped with big buttons.
const SUGGEST = ['Tacos tonight', 'Something with chicken thighs', 'A cozy soup', 'Saturday pancakes', 'Use up spinach and eggs'];
async function loadBox() {
  try { const r = await (await fetch('recipes')).json(); rec.box = r.recipes || []; rec.canAsk = r.canAsk !== false; } catch { rec.box = rec.box || []; }
  schedule();
}
async function postJson(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
function recipesScreen() {
  if (rec.box === null) loadBox();
  let body;
  if (rec.view === 'loading') body = `<div class="page full"><div class="writing"><div class="pen">✎</div><h2>Claude is writing your recipe…</h2><p>${esc(rec.ask)}</p></div></div>`;
  else if (rec.view === 'recipe' && rec.cur) body = recipePages(rec.cur);
  else if (rec.view === 'chat') body = chatPages();
  else {
    const box = (rec.box || []).map((r) => `<div class="boxcard" data-act="r-open" data-id="${esc(r.id)}"><b>${esc(r.title)}</b><span>${esc([r.time_total, r.serves ? `serves ${r.serves}` : ''].filter(Boolean).join(' · '))}</span></div>`).join('');
    body = `<div class="page left"><div class="kicker">The family cookbook</div><h1>What shall we cook?</h1>
        <div class="askrow"><input id="rask" placeholder="Chicken pot pie, something with salmon…" autocomplete="off"><button class="rbtn" data-act="r-ask">Ask Claude</button></div>
        <div class="sugg">${SUGGEST.map((x) => `<button class="rchip" data-act="r-suggest" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        ${rec.msg ? `<div class="rmsg">${esc(rec.msg)}</div>` : ''}
        ${rec.canAsk ? '' : setup.keyCard()}
        <p class="fine">Tap the microphone on the keyboard to say what you want. Claude asks a question or two, offers a few dishes, then writes the one you pick as cards you can flip through.</p></div>
      <div class="page right"><div class="kicker">Recipe box</div>${box || '<p class="fine">Recipes you save show up here.</p>'}</div>`;
  }
  return `${header('Recipes', 'a cookbook Claude writes for you')}<div class="book">${body}</div>`;
}
function recipePages(r) {
  const ings = r.ingredients.map((g, i) => `<div class="ing ${rec.have.has(i) ? 'have' : ''}" data-act="r-have" data-i="${i}"><span class="cb"></span><span><b>${esc(g.amount)}</b> ${esc(g.item)}${g.note ? `<em>, ${esc(g.note)}</em>` : ''}</span></div>`).join('');
  const need = r.ingredients.length - rec.have.size;
  const n = r.steps.length, k = rec.step;
  let card;
  if (k === 0) card = `<div class="snum">Before you start</div><h2>${esc(r.title)}</h2><p class="stext">${esc(r.steps.length)} steps · ${esc(r.time_total)}${r.time_active ? ` (${esc(r.time_active)} hands-on)` : ''}. Tick the ingredients you already have, and add the rest to Groceries.</p>${(r.tips || []).length ? `<div class="tips"><div class="kicker">Tips</div>${r.tips.map((t) => `<p>${esc(t)}</p>`).join('')}</div>` : ''}`;
  else { const st2 = r.steps[k - 1]; card = `<div class="snum">Step ${k} of ${n}</div><h2>${esc(st2.title)}</h2><p class="stext big">${esc(st2.text)}</p>${st2.minutes ? `<div class="mins">⏱ about ${st2.minutes} min · “Hey Siri, set a timer for ${st2.minutes} minutes”</div>` : ''}`; }
  const dots = [...Array(n + 1)].map((_, i) => `<i class="${i === k ? 'on' : ''}" data-act="r-step" data-k="${i}"></i>`).join('');
  return `<div class="page left recipe"><div class="rtop"><button class="rlink" data-act="r-home">‹ Cookbook</button>${r.id ? `<button class="rlink" data-act="r-delete">Remove from box</button>` : `<button class="rlink strong" data-act="r-save">＋ Save to recipe box</button>`}</div>
      <h1>${esc(r.title)}</h1><p class="blurb">${esc(r.blurb)}</p><div class="meta">Serves ${esc(r.serves)} · ${esc(r.time_total)}</div>
      <div class="kicker">Ingredients</div><div class="ings">${ings}</div>
      <div class="rfoot"><button class="rbtn" data-act="r-groceries" ${need ? '' : 'disabled'}>Add ${need} to Groceries</button>${rec.msg ? `<span class="rmsg in">${esc(rec.msg)}</span>` : ''}</div></div>
    <div class="page right stepcard"><div class="scroll cardbody">${card}</div>
      <div class="flip"><button class="rbtn ghost" data-act="r-step" data-k="${Math.max(0, k - 1)}" ${k ? '' : 'disabled'}>‹ Back</button><div class="dots">${dots}</div><button class="rbtn" data-act="r-step" data-k="${Math.min(n, k + 1)}" ${k < n ? '' : 'disabled'}>${k ? 'Next ›' : 'Start cooking ›'}</button></div></div>`;
}
// The talk before a recipe (v0.6.0): Claude asks a question or two ("do you have rice?") with answers to tap,
// then offers 2-3 dishes; tapping one writes its recipe cards. The left page is the chat, the right page the dishes.
function chatPages() {
  const turns = rec.chat.map((t) => `<div class="bub ${t.role === 'user' ? 'me' : 'cl'}">${esc(t.text)}</div>`).join('');
  const last = rec.chat[rec.chat.length - 1];
  const quick = !rec.busy && last?.role === 'assistant' ? (last.quick || []).map((x) => `<button class="rchip" data-act="r-quick" data-q="${esc(x)}">${esc(x)}</button>`).join('') : '';
  let ti = -1; rec.chat.forEach((t, i) => { if (t.options?.length) ti = i; });
  const opts = ti < 0 ? '' : rec.chat[ti].options.map((o, i) => `<div class="optcard"><b>${esc(o.title)}</b><p>${esc(o.blurb)}</p><div class="optfoot"><span>${esc(o.time)}</span><button class="rbtn" data-act="r-make" data-t="${ti}" data-i="${i}">Make this ›</button></div></div>`).join('');
  return `<div class="page left"><div class="rtop"><button class="rlink" data-act="r-home">‹ Cookbook</button></div><div class="kicker">Talking it over</div>
      <div class="scroll chatlog">${turns}${rec.busy ? '<div class="bub cl typing">…</div>' : ''}</div>
      ${quick ? `<div class="sugg">${quick}</div>` : ''}
      ${rec.msg ? `<div class="rmsg">${esc(rec.msg)}</div>` : ''}
      <div class="askrow"><input id="rsay" placeholder="Answer, or say what you'd change…" autocomplete="off"><button class="rbtn" data-act="r-say" ${rec.busy ? 'disabled' : ''}>Send</button></div></div>
    <div class="page right"><div class="kicker">Ideas</div>${opts || '<p class="fine">Claude will suggest a few dishes once it knows a bit more.</p>'}
      <button class="rlink" data-act="r-skip" ${rec.busy ? 'disabled' : ''}>Skip the questions, just write one ›</button></div>`;
}
// What Claude's turn said, as it goes back to Claude: its words plus the dishes it offered.
const turnText = (t) => t.role === 'assistant' && t.options?.length ? `${t.text}\nDishes offered: ${t.options.map((o) => `${o.title} (${o.blurb})`).join('; ')}` : t.text;
const chatSummary = () => rec.chat.map((t) => `${t.role === 'user' ? 'Cook' : 'Claude'}: ${turnText(t)}`).join('\n');
async function chatSay(q) {
  if (!q || rec.busy) return;
  if (rec.view !== 'chat') { rec.chat = []; rec.view = 'chat'; }
  rec.chat.push({ role: 'user', text: q }); rec.busy = true; rec.msg = ''; render(); chatToBottom();
  const r = await postJson('recipes/chat', { turns: rec.chat.map((t) => ({ role: t.role, text: turnText(t) })) }).catch(() => ({ error: "Couldn't reach the hub server." }));
  rec.busy = false;
  if (r.reply) rec.chat.push({ role: 'assistant', text: r.reply.say, quick: r.reply.quick_replies || [], options: r.reply.options || [] });
  else rec.msg = r.error || 'Something went wrong. Try again.';
  if (tab === 'recipes' && rec.view === 'chat') { render(); chatToBottom(); }
}
function chatToBottom() { const el = stage.querySelector('.chatlog'); if (el) el.scrollTop = el.scrollHeight; }
// Write the recipe cards for a dish picked in the chat (or straight from the chat so far, when the cook skips ahead).
function makeFromChat(o) {
  const talk = chatSummary();
  writeRecipe(o ? `${o.title}: ${o.blurb} (about ${o.time}).\nWhat we talked about first:\n${talk}` : `Pick one good dish from what we talked about and write it.\n${talk}`, o ? o.title : rec.chat[0]?.text);
}
async function writeRecipe(q, shown) {
  if (!q) return;
  rec.view = 'loading'; rec.ask = shown || q; rec.msg = ''; render();
  const r = await postJson('recipes/ask', { ask: q }).catch(() => ({ error: "Couldn't reach the hub server." }));
  if (r.recipe) { rec.cur = { ...r.recipe, ask: (shown || q).slice(0, 200) }; rec.step = 0; rec.have = new Set(); rec.view = 'recipe'; }
  else { rec.view = rec.chat.length ? 'chat' : 'home'; rec.msg = r.error || 'Something went wrong. Try again.'; }
  render();
}

// ---- Music: a controller for every speaker. Sonos favorites and grouping work on Sonos speakers only;
// optional app buttons open a music app on the tablet to search and browse.
const isSonos = (id) => ha.entities[id]?.platform === 'sonos' || (C.sonos || []).includes(id);
const playing = (s) => s && s.state === 'playing';
function groupOf(id) { const g = st(id)?.attributes.group_members; return Array.isArray(g) && g.length ? g : [id]; }
function inGroupWith(a, b) { return a !== b && canGroup(a) && canGroup(b) && groupOf(a).includes(b); }
// Music Assistant (v0.9.0): when HA has Music Assistant players (they carry a mass_player_type attribute), the Music
// tab uses them: search every signed-in service, browse the library, and play on any speaker. Each Sonos then shows
// up twice in HA (its own entity and Music Assistant's); only Music Assistant's are listed. Without Music
// Assistant, the tab is the speaker controller with Sonos favorites, as before.
const mass = { entry: undefined, q: '', results: null, busy: false, msg: '', lib: {}, libFor: {} };
const isMass = (id) => st(id)?.attributes?.mass_player_type !== undefined;
const massIds = () => Object.keys(ha.states).filter((id) => id.startsWith('media_player.') && isMass(id));
const massOn = () => massIds().length > 0;
// The speakers the Music tab lists, as [entity_id, name]: Music Assistant's (available first, by name), or config.js's.
function speakerList() {
  if (!massOn()) return C.speakers;
  // The name picked in Settings > Speakers first (it also fixes Music Assistant's "Unnamed Room"), then HA's.
  const name = (id) => (C.speakers.find(([e]) => e === id) || [])[1] || String(st(id).attributes.friendly_name || id).trim();
  return massIds().sort((a, b) => (st(a).state === 'unavailable') - (st(b).state === 'unavailable') || name(a).localeCompare(name(b))).map((id) => [id, name(id)]);
}
const GROUPING = 524288;   // MediaPlayerEntityFeature.GROUPING
const canGroup = (id) => (massOn() ? !!(st(id)?.attributes.supported_features & GROUPING) : isSonos(id));
async function massEntry() {
  if (mass.entry) return mass.entry;
  try {
    const r = await ha.callWS({ type: 'config_entries/get', domain: 'music_assistant' });
    mass.entry = (r.find((e) => e.state === 'loaded') || r[0])?.entry_id || null;
  } catch { mass.entry = null; }
  return mass.entry;
}
// Music Assistant keeps favorites, and with a provider filter per user each person's own Spotify, per user. The
// app options name the default user (music_assistant_user) and everyone else (music_assistant_users); the Music
// tab's "Listening as" chips switch between them, and each tablet remembers its last pick (0.9.8).
const WHO_KEY = 'homeos.musicUser';
let massCfgP = null;
const massCfg = () => (massCfgP ||= fetch('settings').then((r) => r.json())
  .then((j) => ({ def: j.musicUser || '', users: Array.isArray(j.musicUsers) ? j.musicUsers : (j.musicUser ? [j.musicUser] : []), who: Array.isArray(j.musicWho) ? j.musicWho : [] }))
  .catch(() => { massCfgP = null; return { def: '', users: [], who: [] }; }));
mass.users = []; mass.names = {};
massCfg().then((c) => { mass.users = c.users; mass.names = Object.fromEntries(c.who.map((m) => [m.user, m.name])); schedule(); });
async function massUser() {
  const c = await massCfg(), mine = localStorage.getItem(WHO_KEY);
  return mine && c.users.includes(mine) ? mine : c.def;
}
mass.who = '';
massUser().then((u) => { mass.who = u; });
const whoName = (u) => mass.names[u] || u.charAt(0).toUpperCase() + u.slice(1);
function setWho(u) {
  localStorage.setItem(WHO_KEY, u); mass.who = u;
  // Everything read so far belongs to the previous person.
  mass.lib = {}; mass.libFor = {}; mass.shelf = {}; mass.results = null; mass.q = ''; mass.msg = ''; mass.favErr = '';
  mass.view = 'fav'; mass.nav = [];
  render();
}
async function massCall(service, data) {
  const entry = await massEntry();
  const user = await massUser();
  if (user) data = { username: user, ...data };
  if (!entry) throw new Error("Music Assistant isn't connected to Home Assistant.");
  const r = await ha.callWS({ type: 'call_service', domain: 'music_assistant', service, service_data: { config_entry_id: entry, ...data }, return_response: true });
  return r?.response || {};
}
const MASS_KINDS = [['playlists', 'Playlist', 3], ['albums', 'Album', 3], ['artists', 'Artist', 3], ['tracks', 'Song', 6], ['radio', 'Radio', 3]];
async function massSearch(q) {
  mass.q = q; mass.busy = true; mass.msg = ''; render();
  try {
    const r = await massCall('search', { name: q, media_type: ['playlist', 'album', 'artist', 'track', 'radio'], limit: 6 });   // HA 2026.12: limit is top level
    mass.results = MASS_KINDS.flatMap(([k, label, n]) => (r[k] || []).slice(0, n).map((it) => ({ ...it, kind: label })));
    if (!mass.results.length) mass.msg = `Nothing found for “${q}”.`;
  } catch (e) { mass.results = []; mass.msg = e.message || "Search didn't work."; }
  mass.busy = false; render();
}
// Browsing (v0.9.1). The top row is Favorites, then one chip per service Music Assistant has (Spotify, SiriusXM…),
// read from the root of its browse tree on the selected speaker. A service opens as a scrollable list of its folders
// (Playlists, Liked songs…) and items (playlists, channels); folders open further, items play. Search sits behind 🔍.
mass.view = 'fav';          // 'fav' | 'browse' | 'search'
mass.nav = [];              // the browse path: [{ id, type, title }], the service first
mass.tree = {};             // media_content_id -> { children, at } (10 minutes)
mass.services = null;       // [{ id, type, title, thumb }]
const BROWSE_MS = 10 * 60000;
const LIB_SHELVES = [['playlists', 'Playlists'], ['radio', 'Radio'], ['albums', 'Albums'], ['artists', 'Artists']];
async function massBrowse(id, type) {
  const key = id || '(root)', c = mass.tree[key];
  if (c && (c.loading || Date.now() - c.at < BROWSE_MS)) return c;
  mass.tree[key] = { loading: true, children: c?.children };
  try {
    const r = await ha.callWS({ type: 'media_player/browse_media', entity_id: musicSel(), ...(id ? { media_content_id: id, media_content_type: type } : {}) });
    mass.tree[key] = { at: Date.now(), children: r.children || [] };
  } catch (e) { mass.tree[key] = { at: Date.now() - BROWSE_MS + 5000, children: [], error: e?.message || "Couldn't open that." }; }   // retry in 5 s
  schedule();
  return mass.tree[key];
}
async function massServices() {
  if (mass.servicesBusy || (mass.services && Date.now() - (mass.servicesAt || 0) < BROWSE_MS)) return;   // 1.0.7: re-read every 10 minutes
  mass.servicesBusy = true;
  const root = await massBrowse('', '');
  // The library folders (Artists, Albums…) come first and HA's own media sources last; the services are the
  // Music Assistant folders in between.
  // Per-service folders arrive with a later Home Assistant (its dev branch has them; 2026.12 doesn't). Until then,
  // and alongside them, the library shelves: Spotify playlists you follow land in Playlists, SiriusXM channels in Radio.
  const kids = root.children || [];
  const folders = kids.filter((c) => c.media_content_type === 'folder').map((c) => ({ id: c.media_content_id, type: c.media_content_type, title: c.title, thumb: c.thumbnail }));
  const shelves = LIB_SHELVES.filter(([id]) => kids.some((c) => c.media_content_id === id)).map(([id, title]) => ({ id, type: 'music_assistant', title }));
  const next = [...folders, ...shelves];
  if (next.length && !root.error) { mass.services = next; mass.servicesAt = Date.now(); }   // else keep what was there and try again on the next render (MA may still be starting)
  mass.servicesBusy = false;
  schedule();
}
// A library shelf (Playlists, Radio…) for the current person. Home Assistant 2026.12's browse can't be asked as a
// user, so with a user set the shelves come from get_library instead.
mass.shelf = {};
const SHELF_TYPE = { playlists: 'playlist', radio: 'radio', albums: 'album', artists: 'artist' };
// 1.0.7: sorting. order_by values are Music Assistant's. "Recently played" and "Most played" count plays through Music
// Assistant, not in the Spotify app. 'name' is Music Assistant's own default order, so it sends no order_by at all.
const SORTS = [['name', 'A–Z'], ['name_desc', 'Z–A'], ['timestamp_added_desc', 'Newest'], ['last_played_desc', 'Recently played'], ['play_count_desc', 'Most played'], ['random', 'Random']];
const sortsFor = (id) => (id === 'albums' ? [...SORTS.slice(0, 5), ['year_desc', 'Year'], SORTS[5]] : SORTS);
mass.sort = localStorage.getItem('hc.musicSort') || 'name';
const shelfKey = (id) => `${id}|${mass.who}|${mass.sort}`;
async function massShelf(id) {
  const key = shelfKey(id), cur = mass.shelf[key], sort = mass.sort;
  if (cur && (cur.loading || Date.now() - cur.at < BROWSE_MS)) return;
  mass.shelf[key] = { loading: true, items: cur?.items, at: cur?.at || 0 };
  const ask = (order) => massCall('get_library', { media_type: SHELF_TYPE[id], limit: 500, ...(order && order !== 'name' ? { order_by: order } : {}) });
  try {
    let r, note = '';
    try { r = await ask(sort); }
    catch (e) { if (sort === 'name') throw e; r = await ask('name'); note = "This list can't be sorted that way, so it's A–Z."; }
    mass.shelf[key] = { items: r.items || [], at: Date.now(), note };
  } catch (e) { mass.shelf[key] = { items: cur?.items || [], error: e?.message || "Couldn't open that.", at: Date.now() - BROWSE_MS + 5000 }; }   // try again in 5 s
  schedule();
}
// Refresh what Music remembers, so a new Spotify account, favorite or playlist shows up without reloading the page
// (1.0.7: favorites were kept 10 minutes, the service chips and each person's lists until the page reloaded). Old items
// stay on screen while the new ones load. Called when Music opens, on wake, and by the ↻ button.
function massStale(force) {
  const now = Date.now();
  if (!force && now - (mass.checkedAt || 0) < 60000) return;
  mass.checkedAt = now;
  mass.libFor = {}; mass.servicesAt = 0;
  for (const n of Object.values(mass.tree)) n.at = 0;
  for (const n of Object.values(mass.shelf)) n.at = 0;
  massCfgP = null;
  massCfg().then((c) => { mass.users = c.users; mass.names = Object.fromEntries(c.who.map((m) => [m.user, m.name])); schedule(); });
  if (mass.view === 'queue') loadQueue(true);
  schedule();
}
let noteTimer = null;
function massNote(msg) { mass.note = msg || ''; clearTimeout(noteTimer); if (msg) noteTimer = setTimeout(() => { mass.note = ''; schedule(); }, 6000); schedule(); }

// ---- what to do with an item: play, shuffle, play next, add to queue, radio (1.0.7) -------------------------------
const HOW = { play: { enqueue: 'replace' }, shuffle: { enqueue: 'replace', shuffle: true }, next: { enqueue: 'next' }, add: { enqueue: 'add' }, radio: { enqueue: 'replace', radio_mode: true } };
const DONE = { next: 'Will play next', add: 'Added to the queue', radio: 'Playing a radio of similar music', shuffle: 'Shuffling', play: '' };
async function massPlay(t, how) {
  const base = { entity_id: musicSel(), media_id: t.media_id, ...(t.media_type ? { media_type: t.media_type } : {}) };
  try {
    const user = await massUser(), who = user ? { username: user } : {};
    if (how === 'shuffle') {
      // Plays shuffled in one call when Music Assistant takes it, else plays and then turns shuffle on.
      try { await ha.callService('music_assistant', 'play_media', { ...who, ...base, ...HOW.shuffle }); }
      catch { await ha.callService('music_assistant', 'play_media', { ...who, ...base, enqueue: 'replace' }); await ha.callService('media_player', 'shuffle_set', { entity_id: base.entity_id, shuffle: true }); }
    } else await ha.callService('music_assistant', 'play_media', { ...who, ...base, ...HOW[how] });
    massNote(DONE[how]);
    setTimeout(() => loadQueue(true), 800);
  } catch (e) { massNote(how === 'radio' ? "That one can't make a radio." : (e?.message || "Couldn't do that.")); }
}
// The item behind a ⋯ or a tap: one shape for library items, search results and provider folders.
function massTarget(d) {
  if (d.list === 'browse') {
    const here = mass.nav[mass.nav.length - 1], c = mass.tree[here?.id]?.children?.[Number(d.i)];
    return c && { media_id: c.media_content_id, media_type: PLAY_TYPES[c.media_class], name: c.title, sub: '' };
  }
  const it = (d.list === 'results' ? mass.results : d.list === 'shelf' ? mass.shelf[shelfKey(mass.nav[0]?.id)]?.items : mass.lib.fav)?.[Number(d.i)];
  return it && { media_id: it.uri, media_type: it.media_type, name: it.name, sub: it.kind || '' };
}

// ---- Up next: the speaker's queue, with move, remove and jump (1.0.7) --------------------------------------------
// music_assistant.get_queue answers with the queue; the reply is read loosely and the raw shape is kept for Settings >
// Connection, because it was written without a Pi to check it against.
const queue = { id: null, items: null, cur: null, curId: null, at: 0, busy: false, key: '' };
async function loadQueue(force) {
  const id = musicSel();
  if (!massOn() || !id) return;
  if (queue.busy) { queue.again = true; return; }
  if (!force && queue.id === id && Date.now() - queue.at < 5000) return;
  queue.busy = true; queue.id = id; queue.at = Date.now();
  try {
    const r = await ha.callWS({ type: 'call_service', domain: 'music_assistant', service: 'get_queue', service_data: { limit: 60 }, target: { entity_id: id }, return_response: true });
    const body = r?.response?.[id] || r?.response || {};
    const list = Array.isArray(body) ? body : (body.items || body.queue_items || []);
    (ha.debug ||= {}).queue = JSON.stringify(r?.response ?? r).slice(0, 700);
    queue.items = Array.isArray(list) ? list : null;
    queue.cur = typeof body.current_index === 'number' ? body.current_index : null;
    queue.curId = body.current_item?.queue_item_id || null;
    queue.err = '';
  } catch (e) { queue.items = null; queue.err = e?.message || "Couldn't read the queue."; (ha.debug ||= {}).queue = 'error: ' + queue.err; }
  queue.busy = false;
  if (queue.again) { queue.again = false; setTimeout(() => loadQueue(true), 300); }
  schedule();
}
const qName = (it) => it.name || it.media_item?.name || it.media_item?.title || 'Unknown';
const qSub = (it) => (it.media_item?.artists || []).map((a) => a.name).join(', ') || it.artist || '';
function queueView() {
  if (queue.err) return `<div class="muted hint">Couldn't read the queue: ${esc(queue.err)}</div>`;
  if (!queue.items) return '<div class="muted hint">Loading the queue…</div>';
  let at = queue.cur;
  if (at === null && queue.curId) at = queue.items.findIndex((it) => it.queue_item_id === queue.curId);
  const rows = queue.items.map((it, i) => [it, i]).filter(([, i]) => at === null || at < 0 || i > at);
  if (!rows.length) return '<div class="muted hint">Nothing queued after this. Use Play next or Add to queue (the ⋯ on any item).</div>';
  return `<div class="mlist scroll">${rows.map(([it, i], k) => `<div class="mrow"><button class="mitem" data-act="q-play" data-q="${esc(it.queue_item_id)}"><span><b>${esc(qName(it))}</b><em>${esc(qSub(it))}</em></span></button>
    <button class="pill sm" data-act="q-move" data-q="${esc(it.queue_item_id)}" data-d="-1" ${k ? '' : 'disabled'}>▲</button><button class="pill sm" data-act="q-move" data-q="${esc(it.queue_item_id)}" data-d="1" ${k < rows.length - 1 ? '' : 'disabled'}>▼</button><button class="pill sm" data-act="q-del" data-q="${esc(it.queue_item_id)}">✕</button></div>`).join('')}</div>`;
}
async function queueDo(svc, data) {
  try { await ha.callService('music_assistant', svc, { entity_id: musicSel(), ...data }); } catch (e) { massNote(e?.message || "Couldn't do that."); }
  setTimeout(() => loadQueue(true), 500);
}
async function massFavorites() {
  if (Date.now() - (mass.libFor.fav || 0) < BROWSE_MS) return;
  mass.libFor.fav = Date.now();
  try {
    // HA 2026.12's get_library takes limit/offset at the top level (an unknown key fails the whole call).
    // Its favorite filter can come back empty from Music Assistant even though the items carry favorite: true,
    // so read the library and keep the favorites here (0.9.6).
    // With a Music Assistant user set, ask for that user's favorites; without one, read the library and keep
    // what's marked favorite (the favorite filter comes back empty without a user).
    const user = await massUser();
    const lib = (t) => massCall('get_library', user ? { media_type: t, favorite: true, limit: 100 } : { media_type: t, limit: 500 })
      .then((r) => (r.items || []).filter((it) => it.favorite !== false)).catch((e) => { console.warn('favorites', t, e); mass.favErr = e?.message || String(e); return []; });
    mass.favErr = '';
    const got = await Promise.all(['playlist', 'radio', 'album'].map(lib));
    mass.lib.fav = got.flat();
  } catch (e) { mass.lib.fav = []; mass.favErr = e?.message || String(e); }
  // A failed read (often just "not connected" while the page is still opening) is tried again in 5 seconds,
  // not held for 10 minutes as an empty list.
  if (mass.favErr) { mass.libFor.fav = Date.now() - BROWSE_MS + 5000; if (/not connected|disconnected/.test(mass.favErr)) { mass.favErr = ''; if (!mass.lib.fav.length) mass.lib.fav = null; } }
  schedule();
}
const itemSub = (it) => [it.kind, (it.artists || []).map((a) => a.name).join(', ')].filter(Boolean).join(' · ');
function itemBtn(it, i, list) {
  const img = it.image ? ` style="background-image:url('${esc(it.image)}')"` : '';
  return `<div class="mrow"><button class="mitem" data-act="m-play" data-list="${list}" data-i="${i}"><i class="mimg"${img}></i><span><b>${esc(it.name)}</b><em>${esc(itemSub(it))}</em></span></button><button class="pill sm mmore" data-act="m-more" data-list="${list}" data-i="${i}">⋯</button></div>`;
}
const PLAY_TYPES = { playlist: 'playlist', album: 'album', artist: 'artist', track: 'track' };
function browseRow(c, i) {
  const img = c.thumbnail ? ` style="background-image:url('${esc(c.thumbnail)}')"` : '';
  const open = c.can_expand && (!c.can_play || c.media_content_type === 'folder');
  return `<div class="mrow"><button class="mitem" data-act="${open ? 'm-open' : 'm-bplay'}" data-i="${i}"><i class="mimg"${img}></i><span><b>${esc(c.title)}</b><em>${open ? 'Open ›' : ''}</em></span></button>${c.can_play ? `<button class="pill sm mmore" data-act="m-more" data-list="browse" data-i="${i}">⋯</button>` : ''}</div>`;
}
function massFind(names) {
  massServices();
  const chips = [`<button class="pill sm ${mass.view === 'fav' ? 'on' : ''}" data-act="m-fav-view">★ Favorites</button>`,
    ...(mass.services || []).map((sv, i) => `<button class="pill sm ${mass.view === 'browse' && mass.nav[0]?.id === sv.id ? 'on' : ''}" data-act="m-svc" data-i="${i}">${esc(sv.title)}</button>`),
    `<button class="pill sm ${mass.view === 'search' ? 'on' : ''}" data-act="m-search-view">🔍</button>`,
    `<button class="pill sm ${mass.view === 'queue' ? 'on' : ''}" data-act="m-queue-view">☰ Up next</button>`].join('');
  let body;
  if (mass.view === 'search') {
    const box = `<div class="askrow"><input id="msearch" placeholder="Songs, artists, playlists, radio…" autocomplete="off" value="${esc(mass.q)}"><button class="pill dark" data-act="m-search">Search</button></div>`;
    body = box + (mass.busy ? '<div class="muted hint">Searching…</div>' : mass.results ? `${mass.msg ? `<div class="muted hint">${esc(mass.msg)}</div>` : ''}<div class="mlist scroll">${mass.results.map((it, i) => itemBtn(it, i, 'results')).join('')}</div>` : '');
  } else if (mass.view === 'queue') {
    if (!queue.items && !queue.err) loadQueue(true);
    body = queueView();
  } else if (mass.view === 'browse' && mass.nav.length === 1 && mass.who && SHELF_TYPE[mass.nav[0].id] && mass.nav[0].type === 'music_assistant') {
    const id = mass.nav[0].id, sh = mass.shelf[shelfKey(id)];
    massShelf(id);   // re-reads when older than 10 minutes, showing the old items meanwhile
    const items = sh?.items || [];
    const kind = { playlists: 'Playlist', radio: 'Radio', albums: 'Album', artists: 'Artist' }[id];
    const sorts = `<div class="mtabs msort"><span class="muted">Sort</span>${sortsFor(id).map(([k, n]) => `<button class="pill sm ${mass.sort === k ? 'on' : ''}" data-act="m-sort" data-k="${k}">${n}</button>`).join('')}</div>`;
    body = sorts + (!sh || (sh.loading && !sh.items) ? '<div class="muted hint">Loading…</div>' : sh.error && !items.length ? `<div class="muted hint">${esc(sh.error)}</div>`
      : !items.length ? '<div class="muted hint">Nothing here.</div>'
      : `${sh.note ? `<div class="muted hint">${esc(sh.note)}</div>` : ''}<div class="mlist scroll">${items.map((it, i) => itemBtn({ ...it, kind }, i, 'shelf')).join('')}</div>`);
  } else if (mass.view === 'browse' && mass.nav.length) {
    const here = mass.nav[mass.nav.length - 1], node = mass.tree[here.id];
    massBrowse(here.id, here.type);   // re-reads when older than 10 minutes
    const crumbs = mass.nav.length > 1 ? `<button class="pill sm" data-act="m-back">‹ ${esc(mass.nav[mass.nav.length - 2].title)}</button> <b class="mhere">${esc(here.title)}</b>` : '';
    const kids = node?.children || [];
    body = `${crumbs ? `<div class="mcrumbs">${crumbs}</div>` : ''}${!node || (node.loading && !kids.length) ? '<div class="muted hint">Loading…</div>'
      : node.error ? `<div class="muted hint">${esc(node.error)}</div>` : !kids.length ? '<div class="muted hint">Nothing here.</div>'
      : `<div class="mlist scroll">${kids.map(browseRow).join('')}</div>`}`;
  } else {
    massFavorites();
    const items = mass.lib.fav;
    body = !items ? '<div class="muted hint">Loading favorites…</div>' : !items.length && mass.favErr ? `<div class="muted hint">Couldn't load favorites: ${esc(mass.favErr)}</div>` : !items.length ? '<div class="muted hint">No favorites yet. Tap the heart on playlists and stations in Music Assistant, or pick a service above.</div>'
      : `<div class="mlist scroll">${items.map((it, i) => itemBtn({ ...it, kind: it.media_type === 'radio' ? 'Radio' : it.media_type === 'album' ? 'Album' : 'Playlist' }, i, 'fav')).join('')}</div>`;
  }
  const who = mass.users.length > 1 ? `<div class="mtabs mwho"><span class="muted">Listening as</span>${mass.users.map((u) => `<button class="pill sm ${u === mass.who ? 'on' : ''}" data-act="m-who" data-u="${esc(u)}">${esc(whoName(u))}</button>`).join('')}</div>` : '';
  return `<div class="card mfind"><h3>Find music <button class="pill sm mrefresh" data-act="m-refresh" title="Look for new playlists, favorites and accounts">↻</button></h3>${who}<div class="mtabs">${chips}</div>${mass.note ? `<div class="fmsg mnote">${esc(mass.note)}</div>` : ''}${body}<div class="muted hint">Plays on ${esc(names)}.</div></div>`;
}

function musicSel() {
  const ids = speakerList().map(([id]) => id).filter((id) => st(id));
  if (!music.sel || !st(music.sel) || !ids.includes(music.sel)) music.sel = ids.find((id) => playing(st(id)) && isSonos(id)) || ids.find((id) => playing(st(id))) || ids.find((id) => st(id).state !== 'unavailable') || C.kitchenSpeaker;
  // A grouped Sonos speaker is controlled through its group's leader (the first member).
  return music.sel;
}
function mediaPos(a) {
  if (typeof a.media_position !== 'number' || !a.media_duration) return null;
  let p = a.media_position;
  if (a.media_position_updated_at && playing({ state: a._state })) p += (Date.now() - Date.parse(a.media_position_updated_at)) / 1000;
  return [Math.min(p, a.media_duration), a.media_duration];
}
async function loadFavorites(id) {
  if (!isSonos(id) || music.favsFor === id) return;
  music.favsFor = id;
  try {
    const r = await ha.callWS({ type: 'media_player/browse_media', entity_id: id, media_content_id: '', media_content_type: 'favorites' });
    music.favs = (r.children || []).filter((c) => c.can_play !== false);
  } catch { music.favs = []; }
  schedule();
}
function musicScreen() {
  // 0.9.12: until HA's states arrive, show a placeholder. Without states the page can't see Music Assistant yet and
  // used to flash the old app-button layout first.
  if (!Object.keys(ha.states).length) return `${header('Music', '')}<div class="music"><div class="col"><div class="card"><h3>Music</h3><div class="empty">Connecting to Home Assistant…</div></div></div><div class="col"></div></div>`;
  const sel = musicSel(), s = st(sel), a = s?.attributes || {};
  const group = canGroup(sel) ? groupOf(sel).filter((id) => st(id)) : [sel];
  const names = group.map(spkName).join(' + ');
  const on = playing(s) || s?.state === 'paused';
  const title = on ? (a.media_title || a.app_name || a.source || 'Playing') : 'Nothing playing';
  const sub = on ? [a.media_artist, a.media_album_name && a.media_album_name !== a.media_title ? a.media_album_name : ''].filter(Boolean).join(' · ') : (massOn() ? 'Search or pick from your library' : 'Pick a favorite, or open an app');
  const app = on ? (a.app_name || a.source || '') : '';
  const pos = on ? mediaPos({ ...a, _state: s.state }) : null;
  const art = a.entity_picture ? ` style="background-image:url('${esc(a.entity_picture)}')"` : '';
  const vol = typeof a.volume_level === 'number' ? Math.round(a.volume_level * 100) : null;
  const spks = speakerList();
  const nplaying = spks.filter(([id]) => playing(st(id))).length;
  if (massOn()) { const qk = `${sel}|${a.media_content_id || ''}|${a.media_title || ''}|${s?.state}`; if (qk !== queue.key) { queue.key = qk; if (mass.view === 'queue') loadQueue(true); } }
  const now = `<div class="card np2"><h3>Now playing · ${esc(names)}</h3>
    <div class="np"><div class="art big"${on ? art : ''}></div><div class="nptext"><b>${esc(title)}</b><span class="muted">${esc(sub)}</span><span class="muted">${esc(app)}</span>
      ${pos ? `<div class="prog"><i style="width:${(100 * pos[0] / pos[1]).toFixed(1)}%"></i></div><div class="pt"><span>${mmss(Math.round(pos[0]))}</span><span>${mmss(Math.round(pos[1]))}</span></div>` : ''}</div></div>
    <div class="ctl"><button class="pill" data-act="m-media" data-svc="media_previous_track">${ICON.media_previous_track}</button><button class="pill" data-act="m-media" data-svc="media_play_pause">${ICON.media_play_pause}</button><button class="pill" data-act="m-media" data-svc="media_next_track">${ICON.media_next_track}</button><button class="pill" data-act="m-vol" data-id="${sel}" data-d="-0.05">−</button><button class="pill" data-act="m-vol" data-id="${sel}" data-d="0.05">＋</button></div>
    ${on && massOn() && (a.shuffle !== undefined || a.repeat !== undefined) ? `<div class="ctl"><button class="pill ${a.shuffle ? 'on' : ''}" data-act="m-shuffle">🔀 Shuffle ${a.shuffle ? 'on' : 'off'}</button><button class="pill ${a.repeat && a.repeat !== 'off' ? 'on' : ''}" data-act="m-repeat">🔁 Repeat ${esc(a.repeat || 'off')}</button></div>` : ''}
    ${vol !== null ? `<div class="muted volnote">Volume ${vol}${group.length > 1 ? ' · each speaker\'s volume is on the right' : ''}</div>` : ''}</div>`;
  const apps = !(C.musicApps || []).length ? '' : `<div class="card"><h3>Open an app</h3><div class="apps">${(C.musicApps || []).map(([n, url, color]) => `<a class="appbtn" href="${esc(url)}" style="background:${esc(color)}">${esc(n)}</a>`).join('')}</div>
    <div class="muted hint">Opens the app on this tablet to search and browse. Send it to a speaker with AirPlay or Spotify Connect, then come back here.</div></div>`;
  let favs;
  if (massOn()) favs = null;
  else if (!isSonos(sel)) favs = `<div class="muted hint">Favorites play on the Sonos speakers. Pick ${esc(C.speakers.map(([id]) => id).filter(isSonos).map(speakerName).join(' or ') || 'a Sonos speaker')} on the right.</div>`;
  else if (!music.favs || music.favsFor !== sel) { loadFavorites(sel); favs = '<div class="muted hint">Loading favorites…</div>'; }
  else if (!music.favs.length) favs = '<div class="muted hint">No Sonos favorites yet. Add some in the Sonos app (the heart on any playlist or station).</div>';
  else favs = `<div class="favs">${music.favs.slice(0, 9).map((f, i) => `<button class="fav" data-act="m-fav" data-i="${i}"><b>${esc(f.title)}</b>${f.app ? `<span>${esc(f.app)}</span>` : ''}</button>`).join('')}</div><div class="muted hint">Plays on ${esc(names)}. Saved as favorites in the Sonos app.</div>`;
  const rows = spks.filter(([id]) => st(id)).map(([id, n]) => {
    const t = st(id), v = typeof t.attributes.volume_level === 'number' ? t.attributes.volume_level : null;
    const isSel = id === sel, grouped = inGroupWith(sel, id);
    let tag = '';
    if (!isSel && canGroup(sel) && canGroup(id) && t.state !== 'unavailable') tag = grouped ? `<button class="pill sm on" data-act="m-unjoin" data-id="${id}">Grouped ✓</button>` : `<button class="pill sm" data-act="m-join" data-id="${id}">＋ Group</button>`;
    else if (isSel && group.length > 1) tag = `<button class="pill sm" data-act="m-unjoin" data-id="${id}">Leave group</button>`;
    const what = playing(t) ? esc(t.attributes.media_title || t.attributes.app_name || 'Playing') : t.state === 'unavailable' ? 'Offline' : '';
    return `<div class="spk ${isSel ? 'sel' : ''} ${playing(t) || grouped ? 'amb' : ''}" data-act="m-sel" data-id="${id}"><div class="sn"><b>${esc(n)}</b><span>${what}</span></div>${tag}
      ${v !== null ? `<div class="vol"><button class="vb" data-act="m-vol" data-id="${id}" data-d="-0.05">−</button><div class="vbar"><i style="width:${Math.round(v * 100)}%"></i></div><button class="vb" data-act="m-vol" data-id="${id}" data-d="0.05">＋</button></div>` : ''}</div>`;
  }).join('');
  return `${header('Music', nplaying ? `${nplaying} speaker${nplaying > 1 ? 's' : ''} playing` : 'nothing playing')}
  <div class="music"><div class="col">${now}${massOn() ? '' : apps}${massOn() ? '' : `<div class="card"><h3>Favorites · one tap</h3>${favs}</div>`}<div class="card spks"><h3>Speakers · tap one to control it</h3>${rows}</div></div>
    <div class="col">${massOn() ? massFind(names) : ''}</div></div>`;
}

// The "Add by voice" card, worded for the service the list comes from (0.9.8): Google Tasks and Todoist have their
// own assistants; Home Assistant's own lists (and Reminders lists synced into them by the HA app) take Assist or Siri.
function voiceCard(eid, name) {
  const platform = ha.entities?.[eid]?.platform || '';
  const list = String(name || 'grocery list').toLowerCase();
  const [say, how] = platform === 'google_tasks'
    ? [`“Hey Google, add peanut butter to my ${list.replace(/ list$/, "")} list”`, 'Google Assistant adds it to Google Tasks when that’s set as its list app. It shows here within a few minutes.']
    : platform === 'todoist'
      ? [`“Add peanut butter to ${list} in Todoist”`, 'Works with Siri, Google Assistant or Alexa once Todoist is linked to it. It shows here within a few minutes.']
      : [`“Add peanut butter to the ${list}”`, 'Say it to Assist in the Home Assistant app on any phone. If this list is synced with Apple Reminders, Siri works too.'];
  return `<div class="card"><h3>Add by voice</h3><div class="say">${esc(say)}</div><div class="muted">${esc(how)}</div></div>`;
}
// ---- Lists: every shared list (any HA to-do list: Local To-do, Google Tasks, Todoist, Reminders via the HA app) ----------
// The grocery list is grouped by aisle. The aisle comes from the item's words; anything unknown goes under Other.
const AISLES = [
  ['Frozen', /\bfrozen\b|ice cream|popsicle/],
  ['Pantry', /peanut butter|almond butter|pasta|noodle|\brice\b|flour|sugar|cereal|\boil\b|vinegar|sauce|salsa|beans|soup|broth|stock|coffee|\btea\b|spice|\bsalt\b|pepper flakes|snack|cracker|chips|canned|\bnuts?\b|honey|syrup|oats|granola|jam|jelly|ketchup|mustard|mayo|baking/],
  ['Produce', /lemon|lime|apple|banana|spinach|lettuce|onion|garlic|potato|tomato|carrot|berr|avocado|grape|orange|celery|cucumber|broccoli|cilantro|basil|parsley|mushroom|fruit|salad|kale|zucchini|squash|pear|peach|melon|ginger|scallion|herbs|bell pepper|jalape/],
  ['Meat & fish', /chicken|beef|pork|turkey|bacon|sausage|\bfish\b|salmon|shrimp|\bham\b|steak|ground|hot dog|deli/],
  ['Dairy & eggs', /milk|\beggs?\b|cheese|parmesan|cheddar|mozzarella|butter|yogurt|yoghurt|cream|half and half/],
  ['Bakery', /bread|bagel|\bbuns?\b|tortilla|\brolls?\b|muffin|croissant|pita/],
  ['Pets', /kitten|\bcat\b|litter|\bdog\b|treats/],
  ['Household', /paper towel|toilet paper|tissue|soap|detergent|trash bag|garbage bag|\bfoil\b|plastic wrap|sponge|batter|napkin|cleaner|bleach|dishwasher|ziploc/],
];
function aisleOf(text) { const t = String(text).toLowerCase(); return (AISLES.find(([, re]) => re.test(t)) || ['Other'])[0]; }
function todoLists() {
  const ids = C.lists || Object.keys(ha.states).filter((id) => id.startsWith('todo.'));
  return ids.filter((id) => st(id)).sort((a, b) => (b === C.groceries) - (a === C.groceries));
}
function listName(id) { return id === C.groceries ? 'Groceries' : st(id)?.attributes.friendly_name || id; }
async function loadList(eid) {
  if (!eid || !st(eid)) return;
  try { lists.items[eid] = (await ha.callWS({ type: 'todo/item/list', entity_id: eid })).items || []; } catch { /* keep the last copy */ }
  if (eid === C.groceries) groceries = lists.items[eid];
}
function itemRow(eid, i) {
  return `<div class="li ${i.status === 'completed' ? 'done' : ''}" data-act="list-toggle" data-eid="${esc(eid)}" data-uid="${esc(i.uid)}"><span class="cb"></span><span>${esc(i.summary)}</span></div>`;
}
function listsScreen() {
  const ids = todoLists();
  if (!ids.length) return `${header('Lists', '')}<div class="later"><div class="card"><h3>No lists yet</h3>The Lists tab shows Home Assistant's to-do lists. Add the ones your family uses in Home Assistant (Settings › Devices & services): Google Tasks, Todoist, Apple Reminders through the HA app, or Home Assistant's own Local To-do lists.</div></div>`;
  if (!lists.sel || !ids.includes(lists.sel)) lists.sel = ids[0];
  const eid = lists.sel, items = lists.items[eid] || [];
  const open = items.filter((i) => i.status === 'needs_action'), done = items.filter((i) => i.status === 'completed');
  const left = ids.map((id) => `<div class="lname ${id === eid ? 'on' : ''}" data-act="list-open" data-eid="${esc(id)}"><span>${esc(listName(id))}</span><b>${esc(st(id).state)}</b></div>`).join('');
  let body;
  if (eid === C.groceries && lists.byAisle) {
    const groups = new Map();
    for (const i of open) { const a = aisleOf(i.summary); if (!groups.has(a)) groups.set(a, []); groups.get(a).push(i); }
    const order = [...AISLES.map(([a]) => a), 'Other'];
    body = order.filter((a) => groups.has(a)).map((a) => `<h4>${esc(a)}</h4>${groups.get(a).map((i) => itemRow(eid, i)).join('')}`).join('');
  } else body = open.map((i) => itemRow(eid, i)).join('');
  if (done.length) body += `<h4>Checked off</h4>${done.slice(0, 6).map((i) => itemRow(eid, i)).join('')}`;
  if (!items.length) body = '<div class="muted none">Nothing on this list</div>';
  const name = listName(eid);
  return `${header('Lists', '')}
  <div class="lists">
    <div class="card"><h3>Lists</h3>${left}</div>
    <div class="card litems"><h3>${esc(name)}</h3><div class="scroll">${body}</div>
      <div class="addrow"><input id="litem" placeholder="Add to ${esc(name)}…" autocomplete="off"><button class="pill dark" data-act="list-add">Add</button></div></div>
    <div class="col">
      ${voiceCard(eid, name)}
      <div class="card"><h3>Clean up</h3><div class="stack"><button class="pill" data-act="list-clear">Clear checked items${done.length ? ` (${done.length})` : ''}</button>${eid === C.groceries ? `<button class="pill" data-act="list-aisle">${lists.byAisle ? 'Show in list order' : 'Sort by aisle'}</button>` : ''}</div></div>
    </div>
  </div>`;
}

// ---- Timers: every kitchen timer, big ------------------------------------------------------------------
function timersScreen() {
  const have = C.timers.map(st).filter(Boolean);
  if (!have.length) return `${header('Timers', '')}<div class="later"><div class="card"><h3>Not set up yet</h3>The kitchen timers aren't in Home Assistant yet (digital-twin PR 8).</div></div>`;
  const cards = have.map((s, n) => {
    if (s.state === 'idle') return `<div class="card tbig idle"><h3>Timer ${n + 1}</h3><div class="free">Free</div><div class="btns">${[1, 5, 10, 15].map((m) => `<button class="pill" data-act="timer-quick" data-min="${m}">${m} min</button>`).join('')}<button class="pill" data-act="timer-new">Name it…</button></div></div>`;
    const left = timerLeft(s), total = Math.max(left, toSecs(s.attributes.duration) || left || 1);
    const pct = Math.max(0, Math.min(100, 100 * left / total));
    const paused = s.state === 'paused';
    return `<div class="card tbig timer"><h3>${esc(timerLabel(s))}${paused ? ' · paused' : ''}</h3><div class="big">${mmss(left)}</div>
      <div class="prog"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="btns">${[['+1 min', 60], ['+5', 300], ['+10', 600]].map(([t, v]) => `<button class="pill" data-act="timer-plus" data-id="${s.entity_id}" data-secs="${v}">${t}</button>`).join('')}
      <button class="pill" data-act="timer-pause" data-id="${s.entity_id}">${paused ? 'Resume' : 'Pause'}</button><button class="pill" data-act="timer-cancel" data-id="${s.entity_id}">Cancel</button></div></div>`;
  }).join('');
  return `${header('Timers', 'the kitchen Sonos chimes and says the name when one ends')}
  <div class="timers">${cards}</div>
  <div class="card tsay"><h3>By voice</h3><div class="say">“Hey Siri, kitchen timer”</div><div class="muted">Siri asks how many minutes and what it's for. “Hey Siri, cancel kitchen timer” stops one.</div></div>`;
}

// ---- the family calendar (from the hub server's /cal) -------------------------------------------------------
const skyNote = (s) => `The calendar didn't load. ${esc(s?.message || '')}`;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + n); return x; };
const SHORT = { 'School Calendar': 'School', 'Household Events': 'Household', 'Parenting Schedules': 'Parenting', 'Uncategorized': 'Other' };
function weekFrom(offset) { return addDays(new Date(), offset * 7); }
function calData(offset = 0) { return cal.weeks[ymd(weekFrom(offset))]; }
function catOf(data, id) { return data?.categories?.find((c) => c.id === id); }
function catName(c) { return c ? SHORT[c.name] || c.name : ''; }
function colorsOf(data, who) { const cs = who.map((id) => catOf(data, id)?.color).filter(Boolean); return cs.length ? cs : ['#CBBCBF']; }
function barStyle(cs) { return cs.length === 1 ? `background:${cs[0]}` : `background:linear-gradient(${cs.map((c, i) => `${c} ${i * 100 / cs.length}%,${c} ${(i + 1) * 100 / cs.length}%`).join(',')})`; }
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#1F2933' : '#FFFFFF';
}
// Events on one day. All-day events run 00:00Z to the next 00:00Z, so their dates are read as written.
function eventsOn(data, day) {
  if (!data?.events) return [];
  const key = ymd(day), next = addDays(day, 1);
  return data.events.filter((e) => {
    if (!shown(e.who)) return false;
    if (e.allDay) return e.start.slice(0, 10) <= key && e.end.slice(0, 10) > key;
    const s = new Date(e.start), en = new Date(e.end);
    return s < next && en > day && (s >= day || key === ymd(s));
  }).sort((a, b) => (b.allDay - a.allDay) || (new Date(a.start) - new Date(b.start)));
}
function lunchesOn(data, day) {
  if (!C.features.lunches) return [];
  const key = ymd(day);
  return (data?.lunches || []).filter((l) => l.date === key && shown(l.who));
}
function hm(iso) { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, ''); }
function timeText(e) { if (e.allDay) return 'All day'; const a = hm(e.start), b = hm(e.end); return a === b ? a : `${a} – ${b}`; }
function evRow(data, e, past) {
  return `<div class="ev${past ? ' past' : ''}" data-act="ev" data-id="${esc(e.id)}"><div class="bar" style="${barStyle(colorsOf(data, e.who))}"></div><div><div class="t">${esc(timeText(e))}</div><b>${esc(e.title)}</b></div></div>`;
}
function lunchRow(data, ls) {
  if (!ls.length) return '';
  const cs = [...new Set(ls.flatMap((l) => colorsOf(data, l.who)))];
  const text = ls.map((l) => { const n = l.who.map((id) => catName(catOf(data, id))).join(' & '); return l.dish ? `${n}: ${l.dish}` : n; }).join(' · ');
  return `<div class="ev lunch"><div class="bar" style="${barStyle(cs)}"></div><div><div class="t">Hot lunch</div><b>${esc(text)}</b></div></div>`;
}
function calProblem(data) {
  const s = data?.status;
  if (!data) return '<div class="soon">Loading the calendar…</div>';
  if (s?.state === 'off' || (s?.state === 'error' && !data.events)) return `<div class="soon">${skyNote(s)}</div>`;
  return '';
}
function todayColumn() {
  const data = calData(0);
  const now = new Date(), today = addDays(now, 0), tom = addDays(now, 1);
  const problem = calProblem(data);
  let html = '<h3>Today</h3>';   // Today follows the Calendar's profile checkboxes (v0.5.5)
  if (problem && !data?.events) return html + problem;
  const todays = eventsOn(data, today).filter((e) => e.allDay || new Date(e.end) > now);
  html += lunchRow(data, lunchesOn(data, today)) + (todays.map((e) => evRow(data, e)).join('') || '<div class="muted none">Nothing else today</div>');
  html += `<h3 class="tom">Tomorrow</h3>${lunchRow(data, lunchesOn(data, tom))}${eventsOn(data, tom).map((e) => evRow(data, e)).join('') || '<div class="muted none">Nothing yet</div>'}`;
  if (cal.only) html += `<div class="muted none">${cal.only.size ? 'Some profiles hidden' : 'All profiles hidden'} · change on Calendar</div>`;
  return html + (problem || '');
}
// The person chips on the Calendar: people, plus any other profile that has something this week.
function calCats(data) {
  const used = new Set((data?.events || []).flatMap((e) => e.who).concat((data?.lunches || []).flatMap((l) => l.who)));
  return (data?.categories || []).filter((c) => c.person || used.has(c.id)).filter((c) => c.name !== 'Uncategorized' || used.has(c.id));
}
function calendarScreen() {
  const data = calData(cal.offset), start = weekFrom(cal.offset), end = addDays(start, 6);
  const fmt = (d, o) => d.toLocaleDateString([], o);
  const range = start.getMonth() === end.getMonth() ? `${fmt(start, { month: 'long', day: 'numeric' })} – ${end.getDate()}` : `${fmt(start, { month: 'short', day: 'numeric' })} – ${fmt(end, { month: 'short', day: 'numeric' })}`;
  const cats = calCats(data);
  const chips = `<button class="chip ${cal.only ? '' : 'on'}" data-act="cal-only" data-id="">Everyone</button>` +
    cats.map((c) => `<button class="chip ${shown([c.id]) ? 'on' : ''}" data-act="cal-only" data-id="${esc(c.id)}"><i style="background:${esc(c.color)}"></i>${esc(catName(c))}</button>`).join('');
  const cols = [...Array(7)].map((_, i) => {
    const d = addDays(start, i);
    const ls = lunchesOn(data, d);
    const lunch = ls.length ? `<div class="chipev lunch">Hot lunch · ${esc(ls.map((l) => l.who.map((id) => catName(catOf(data, id))).join(' & ')).join(', '))}</div>` : '';
    const evs = eventsOn(data, d).map((e) => {
      const cs = colorsOf(data, e.who);
      const dots = cs.length > 1 ? `<em>${cs.slice(1).map((c) => `<i style="background:${c}"></i>`).join('')}</em>` : '';
      return `<div class="chipev" data-act="ev" data-id="${esc(e.id)}" style="background:${cs[0]};color:${inkOn(cs[0])}">${dots}<b>${esc(e.title)}</b>${e.allDay ? '' : `<span>${esc(hm(e.start))}</span>`}</div>`;
    }).join('');
    const isToday = ymd(d) === ymd(new Date());
    return `<div class="dcol${isToday ? ' now' : ''}"><div class="dh">${esc(fmt(d, { weekday: 'short' }))}<b>${d.getDate()}</b></div>${lunch}${evs}</div>`;
  }).join('');
  const problem = calProblem(data);
  return `<div class="head"><div class="clock sm">${clock()}</div><div class="date">${esc(range)}</div>
      <div class="weeknav"><button class="pill" data-act="cal-week" data-d="-1">‹ Last week</button>${cal.offset ? '<button class="pill" data-act="cal-week" data-d="0">This week</button>' : ''}<button class="pill" data-act="cal-week" data-d="1">Next week ›</button><button class="pill" data-act="f-open">⚙ Family</button></div></div>
    <div class="chips">${chips}</div>
    ${problem && !data?.events ? `<div class="later">${problem}</div>` : `<div class="week">${cols}</div>`}`;
}
async function loadCalendar(offset = 0, force = false) {
  const from = weekFrom(offset), key = ymd(from);
  if (!force && cal.weeks[key] && Date.now() - cal.weeks[key].at < 5 * 60 * 1000) return;
  if (loadingCal.has(key)) return;
  loadingCal.add(key);
  try {
    const r = await fetch(`cal?from=${key}&to=${ymd(addDays(from, 6))}${ha.dev ? '&sample' : ''}`);
    const data = await r.json(); data.at = Date.now();
    if (!data.events && cal.weeks[key]?.events) cal.weeks[key].status = data.status; else cal.weeks[key] = data;
  } catch { /* keep the last copy */ }
  loadingCal.delete(key);
  schedule();
}
const loadingCal = new Set();

// ---- Family settings (v0.7.0): the hub's own profiles, calendars and hot lunches ------------------------------
// Opened from the Calendar's ⚙ Family button. Calendars: review each one (its next few events, whose it is,
// hide it, paste a new link). Profiles: add, rename, recolour, reorder. Hot lunch: a school week, kids by day.
const fam = { data: null, view: 'calendars', sel: null, previews: {}, lunchWeek: 0, lunches: {}, msg: '', busy: false, showAllKids: false };
const PALETTE = ['#00526D', '#4A86E7', '#A8D4D3', '#82d7dd', '#1cf30b', '#3FD790', '#b8e986', '#fae600', '#fdb305', '#E8743B', '#F691B2', '#D5B6EC', '#9B59B6', '#CBBCBF'];
const KIND = { google: 'Google calendar', apple: 'Apple calendar', link: 'Calendar link' };
async function loadFamily() {
  try { fam.data = await (await fetch('family')).json(); } catch { fam.msg = "Couldn't reach the hub server."; }
  if (fam.data?.calendars && !fam.data.calendars.some((c) => c.id === fam.sel)) fam.sel = (fam.data.calendars.find((c) => !c.reviewed) || fam.data.calendars[0])?.id || null;
  schedule();
}
async function loadPreview(id, force) {
  if (!id || (!force && fam.previews[id])) return;
  fam.previews[id] = { loading: true };
  try { fam.previews[id] = await (await fetch(`family/preview?id=${encodeURIComponent(id)}`)).json(); } catch { fam.previews[id] = { events: [], status: { state: 'error', message: "Couldn't reach the hub server." } }; }
  schedule();
}
async function famPost(path, body) {
  fam.busy = true; fam.msg = ''; render();
  const r = await postJson(path, body).catch(() => ({ ok: false, error: "Couldn't reach the hub server." }));
  fam.busy = false;
  if (r.ok === false) fam.msg = r.error || 'That didn\'t work.';
  await loadFamily();
  cal.weeks = {}; loadCalendar(0, true);
  return r;
}
const profOf = (id) => fam.data?.profiles?.find((p) => p.id === id);
function statusBadge(s) {
  if (!s) return '';
  if (s.state === 'needs-link') return '<span class="badge warn">Needs its link</span>';
  if (s.state === 'error') return '<span class="badge warn">Not working</span>';
  if (s.state === 'stale') return '<span class="badge warn">Not updating</span>';
  return '';
}
function whoDots(ids) {
  if (!ids.length) return '<span class="muted">No one yet</span>';
  return ids.map((id) => profOf(id)).filter(Boolean).map((p) => `<span class="who"><i style="background:${esc(p.color)}"></i>${esc(catName(p))}</span>`).join('');
}
function famCalendars() {
  const cals = fam.data.calendars;
  const left = cals.map((c) => `<div class="fcal ${c.id === fam.sel ? 'on' : ''} ${c.hidden ? 'dim' : ''}" data-act="f-sel" data-id="${esc(c.id)}">
      <div class="fn"><b>${esc(c.name)}</b>${c.reviewed ? '<span class="ok">✓</span>' : '<span class="badge">To review</span>'}${statusBadge(c.status)}</div>
      <div class="fw">${c.hidden ? '<span class="muted">Hidden</span>' : whoDots(c.profiles)}</div></div>`).join('');
  const todo = cals.filter((c) => !c.reviewed).length;
  const c = cals.find((x) => x.id === fam.sel);
  let right = '<p class="fine">Pick a calendar on the left.</p>';
  if (c) {
    loadPreview(c.id);
    const pv = fam.previews[c.id];
    const st2 = pv?.status || c.status;
    const ev = pv?.loading ? '<div class="muted">Reading the calendar…</div>'
      : !c.hasLink ? `<div class="soon">This calendar needs its private link before the hub can read it. ${c.kind === 'google' ? 'In Google Calendar on a computer: Settings → this calendar → Integrate calendar → <b>Secret address in iCal format</b>. Copy it, then tap Paste its link.' : 'Copy the calendar\'s subscribe link, then tap Paste its link.'}</div>`
      : (pv?.events || []).length ? pv.events.map((e) => `<div class="fev"><span>${esc(new Date(e.allDay ? e.start.slice(0, 10) + 'T12:00' : e.start).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }))}${e.allDay ? '' : ` · ${esc(hm(e.start))}`}</span><b>${esc(e.title)}</b></div>`).join('')
        : st2?.state === 'error' ? `<div class="soon">${esc(st2.message)}</div>` : '<div class="muted">Nothing in the next four months.</div>';
    const chips = fam.data.profiles.map((p) => `<button class="chip ${c.profiles.includes(p.id) ? 'on' : ''}" data-act="f-who" data-id="${esc(p.id)}"><i style="background:${esc(p.color)}"></i>${esc(catName(p))}</button>`).join('');
    right = `<div class="fhead"><h2>${esc(c.name)}</h2><button class="pill sm" data-act="f-rename">Rename</button></div>
      <div class="muted fsub">${esc(KIND[c.kind] || 'Calendar')}${c.host ? ` · ${esc(c.host)}` : ''}${st2?.state === 'stale' ? ` · ${esc(st2.message)}` : ''}</div>
      <h4>Coming up</h4><div class="fevs">${ev}</div>
      <h4>Whose is it?</h4><div class="chips fchips">${chips}</div>
      <div class="btns">
        <button class="pill ${c.hidden ? 'on' : ''}" data-act="f-hide">${c.hidden ? 'Hidden · tap to show' : 'Hide on the hub'}</button>
        <button class="pill" data-act="f-link">${c.hasLink ? 'Paste a new link' : 'Paste its link'}</button>
        <button class="pill" data-act="f-remove">Remove</button>
        ${c.reviewed ? '<span class="muted okline">Reviewed ✓</span>' : '<button class="pill dark" data-act="f-reviewed">Looks right ✓</button>'}
      </div>`;
  }
  return `<div class="fam2"><div class="card fleft"><h3>Calendars${todo ? ` · ${todo} to review` : ''}</h3><div class="scroll">${left || '<p class="fine">No calendars yet.</p>'}</div>
      <div class="btns"><button class="pill" data-act="f-add">＋ Add a calendar</button></div></div>
    <div class="card fright">${right}</div></div>`;
}
function famProfiles() {
  const ps = fam.data.profiles;
  const row = (p, i) => `<div class="fprof"><span class="sw" style="background:${esc(p.color)}"></span><b>${esc(p.name)}</b><span class="muted">${p.person ? 'Person' : 'Label'}</span>
      <span class="sp"></span><button class="pill sm" data-act="f-pmove" data-id="${esc(p.id)}" data-d="-1" ${i ? '' : 'disabled'}>↑</button><button class="pill sm" data-act="f-pmove" data-id="${esc(p.id)}" data-d="1" ${i < ps.length - 1 ? '' : 'disabled'}>↓</button><button class="pill sm" data-act="f-pedit" data-id="${esc(p.id)}">Edit</button></div>`;
  return `<div class="card fprofs"><h3>Profiles · people get a checkbox on Calendar and Today; labels group things like School</h3><div class="scroll">${ps.map(row).join('')}</div>
    <div class="btns"><button class="pill" data-act="f-pedit" data-id="">＋ Add a profile</button></div></div>`;
}
function schoolWeek(offset) { const d = addDays(new Date(), offset * 7); const dow = d.getDay(); return addDays(d, dow === 0 ? 1 : dow === 6 ? 2 : 1 - dow); }
async function loadLunches(offset) {
  const mon = schoolWeek(offset), key = ymd(mon);
  try { fam.lunches[key] = (await (await fetch(`lunches?from=${key}&to=${ymd(addDays(mon, 4))}`)).json()).lunches || []; } catch { fam.lunches[key] = fam.lunches[key] || []; }
  schedule();
}
function famLunch() {
  const mon = schoolWeek(fam.lunchWeek), key = ymd(mon);
  if (!fam.lunches[key]) loadLunches(fam.lunchWeek);
  const ls = fam.lunches[key] || [];
  const people = fam.data.profiles.filter((p) => p.person);
  const used = new Set(ls.flatMap((l) => l.kids));
  const allUsed = new Set(Object.values(fam.lunches).flat().flatMap((l) => l.kids));
  const kids = fam.showAllKids ? people : people.filter((p) => used.has(p.name) || allUsed.has(p.name));
  const days = [...Array(5)].map((_, i) => addDays(mon, i));
  const cell = (p, d) => {
    const l = ls.find((x) => x.date === ymd(d) && x.kids.includes(p.name));
    return `<div class="lcell ${l ? 'has' : ''}" data-act="f-lunch" data-kid="${esc(p.name)}" data-date="${ymd(d)}">${l ? `<b>Hot lunch</b><span>${esc(l.dish || '')}</span>` : '<span class="muted">—</span>'}</div>`;
  };
  const grid = `<div class="lgrid" style="grid-template-columns:150px repeat(5,1fr)"><div></div>${days.map((d) => `<div class="dh">${esc(d.toLocaleDateString([], { weekday: 'short' }))}<b>${d.getDate()}</b></div>`).join('')}
    ${kids.map((p) => `<div class="lkid"><i style="background:${esc(p.color)}"></i>${esc(p.name)}</div>${days.map((d) => cell(p, d)).join('')}`).join('')}</div>`;
  const range = `${mon.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${addDays(mon, 4).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  return `<div class="card flunch"><div class="fhead"><h3>Hot lunch · week of ${esc(range)}</h3><span class="sp"></span>
      <button class="pill sm" data-act="f-lweek" data-d="-1">‹</button>${fam.lunchWeek ? '<button class="pill sm" data-act="f-lweek" data-d="0">This week</button>' : ''}<button class="pill sm" data-act="f-lweek" data-d="1">›</button></div>
    ${kids.length ? grid : '<p class="fine">No hot lunches yet.</p>'}
    <div class="btns"><button class="pill sm" data-act="f-allkids">${fam.showAllKids ? 'Only kids with hot lunches' : 'Show everyone'}</button></div>
    <p class="fine">Easiest: download the school's lunch menu, then tell Claude which days each kid has hot lunch and attach the menu. Claude fills them in here. Tap a day to change it by hand.</p></div>`;
}
function familyScreen() {
  if (!fam.data) { loadFamily(); return `${header('Family settings', '')}<div class="later"><div class="card">Loading…</div></div>`; }
  const views = [['calendars', 'Calendars'], ['profiles', 'Profiles'], ...(C.features.lunches ? [['lunch', 'Hot lunch']] : [])];
  const nav = views.map(([k, n]) => `<button class="chip ${fam.view === k ? 'on' : ''}" data-act="f-view" data-v="${k}">${n}</button>`).join('');
  const body = fam.view === 'profiles' ? famProfiles() : fam.view === 'lunch' ? famLunch() : famCalendars();
  return `<div class="head"><div class="clock sm">${clock()}</div><div class="date">Family settings</div><div class="weeknav"><button class="pill" data-act="f-back">‹ Calendar</button></div></div>
    <div class="chips">${nav}${fam.busy ? '<span class="muted fbusy">Saving…</span>' : ''}${fam.msg ? `<span class="fmsg">${esc(fam.msg)}</span>` : ''}</div>${body}`;
}
function familySheet() {
  const s = sheet;
  if (s.kind === 'f-link') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${s.id ? 'Paste the calendar\'s link' : 'Add a calendar'}</h3>
    ${s.id ? '' : `<input id="fname" value="${esc(s.name || '')}" placeholder="Name (optional), e.g. Lacrosse" autocomplete="off">`}
    <input id="flink" value="${esc(s.url || '')}" placeholder="https://… or webcal://…" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="muted">The link stays on the hub server. It isn't shown again here.</div>${s.msg ? `<div class="fmsg">${esc(s.msg)}</div>` : ''}
    <div class="btns"><button class="pill dark" data-act="f-link-save">${s.busy ? 'Checking…' : 'Save'}</button><button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
  if (s.kind === 'f-rename') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>Rename calendar</h3>
    <input id="fname" value="${esc(s.name)}" autocomplete="off"><div class="btns"><button class="pill dark" data-act="f-rename-save">Save</button><button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
  if (s.kind === 'f-confirm') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${esc(s.title)}</h3><div class="muted">${esc(s.text)}</div>
    <div class="btns"><button class="pill dark" data-act="f-confirm-yes">${esc(s.yes)}</button><button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
  if (s.kind === 'f-profile') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${s.id ? 'Edit profile' : 'New profile'}</h3>
    <input id="fpname" value="${esc(s.name)}" placeholder="Name" autocomplete="off">
    <div class="swatches">${PALETTE.map((c) => `<button class="swatch ${s.color === c ? 'on' : ''}" style="background:${c}" data-act="f-pcolor" data-c="${c}"></button>`).join('')}</div>
    <div class="btns"><button class="pill ${s.person ? 'dark' : ''}" data-act="f-pkind" data-v="1">Person</button><button class="pill ${s.person ? '' : 'dark'}" data-act="f-pkind" data-v="0">Label</button></div>
    ${s.person ? `<input id="fpmuser" value="${esc(s.musicUser || '')}" placeholder="Music Assistant user (optional)" autocomplete="off" autocapitalize="off"><p class="fine">Adds a "Listening as" button on Music for this person.</p>` : ''}
    <div class="btns"><button class="pill dark" data-act="f-psave">Save</button>${s.id ? '<button class="pill" data-act="f-pdelete">Delete</button>' : ''}<button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
  if (s.kind === 'f-lunch') {
    const picks = (fam.data?.dishes || []).map((d) => `<button class="pill sm" data-act="f-dish" data-v="${esc(d)}">${esc(d)}</button>`).join('');
    const day = new Date(s.date + 'T12:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${esc(s.kid)} · ${esc(day)}</h3>
      <input id="fdish" value="${esc(s.dish)}" placeholder="Dish (optional), e.g. Chicken nuggets" autocomplete="off">
      ${picks ? `<div class="btns">${picks}</div>` : ''}
      <div class="btns"><button class="pill dark" data-act="f-lunch-save">Hot lunch</button>${s.has ? '<button class="pill" data-act="f-lunch-clear">No hot lunch</button>' : ''}<button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
  }
  return '';
}
// Family settings taps. Returns true when it handled the tap.
async function familyTap(d) {
  const c = fam.data?.calendars?.find((x) => x.id === fam.sel);
  switch (d.act) {
    case 'f-open': tab = 'family'; fam.msg = ''; loadFamily(); render(); return true;
    case 'f-back': tab = 'calendar'; render(); return true;
    case 'f-view': fam.view = d.v; fam.msg = ''; if (d.v === 'lunch') fam.lunches = {}; render(); return true;
    case 'f-sel': fam.sel = d.id; render(); return true;
    case 'f-who': if (c) { const on = new Set(c.profiles); on.has(d.id) ? on.delete(d.id) : on.add(d.id); c.profiles = [...on]; render(); await famPost('family/calendar', { id: c.id, profiles: c.profiles }); } return true;
    case 'f-hide': if (c) await famPost('family/calendar', { id: c.id, hidden: !c.hidden }); return true;
    case 'f-reviewed': if (c) { await famPost('family/calendar', { id: c.id, reviewed: true }); const next = fam.data.calendars.find((x) => !x.reviewed); if (next) fam.sel = next.id; render(); } return true;
    case 'f-rename': if (c) { sheet = { kind: 'f-rename', name: c.name }; render(); } return true;
    case 'f-rename-save': { const v = document.getElementById('fname')?.value.trim(); sheet = null; if (c && v) await famPost('family/calendar', { id: c.id, name: v }); render(); return true; }
    case 'f-add': sheet = { kind: 'f-link', id: null }; render(); setTimeout(() => document.getElementById('fname')?.focus(), 50); return true;
    case 'f-link': if (c) { sheet = { kind: 'f-link', id: c.id }; render(); setTimeout(() => document.getElementById('flink')?.focus(), 50); } return true;
    case 'f-link-save': {
      const url = document.getElementById('flink')?.value.trim(), name = document.getElementById('fname')?.value.trim();
      if (!url) return true;
      Object.assign(sheet, { busy: true, msg: '', url, name }); render();
      const r = await postJson('family/calendar', { id: sheet.id || undefined, url, ...(name ? { name } : {}) }).catch(() => ({ ok: false, error: "Couldn't reach the hub server." }));
      if (r.ok === false) { sheet.busy = false; sheet.msg = r.error; render(); return true; }
      sheet = null; fam.sel = r.id; delete fam.previews[r.id]; await loadFamily(); cal.weeks = {}; loadCalendar(0, true); render(); return true;
    }
    case 'f-remove': if (c) { sheet = { kind: 'f-confirm', title: `Remove ${c.name}?`, text: 'Its events leave the hub. You can add it again later with its link.', yes: 'Remove', then: ['family/calendar-delete', { id: c.id }] }; render(); } return true;
    case 'f-confirm-yes': { const [p, b] = sheet.then; sheet = null; await famPost(p, b); render(); return true; }
    case 'f-pedit': { const p = profOf(d.id); sheet = { kind: 'f-profile', id: p?.id || '', name: p?.name || '', color: p?.color || PALETTE[1], person: p ? p.person : true, musicUser: p?.musicUser || '' }; render(); return true; }
    case 'f-pcolor': sheet.name = document.getElementById('fpname')?.value ?? sheet.name; sheet.musicUser = document.getElementById('fpmuser')?.value ?? sheet.musicUser; sheet.color = d.c; render(); return true;
    case 'f-pkind': sheet.name = document.getElementById('fpname')?.value ?? sheet.name; sheet.musicUser = document.getElementById('fpmuser')?.value ?? sheet.musicUser; sheet.person = d.v === '1'; render(); return true;
    case 'f-psave': { const name = document.getElementById('fpname')?.value.trim(); if (!name) return true; const s = sheet; sheet = null; await famPost('family/profile', { id: s.id || undefined, name, color: s.color, person: s.person, musicUser: s.person ? (document.getElementById('fpmuser')?.value || '').trim() : '' }); massCfgP = null; massCfg().then((c) => { mass.users = c.users; mass.names = Object.fromEntries(c.who.map((m) => [m.user, m.name])); render(); }); render(); return true; }
    case 'f-pdelete': { const s = sheet; sheet = { kind: 'f-confirm', title: `Delete ${s.name}?`, text: 'Calendars linked to this profile lose it, and its hot lunches go too.', yes: 'Delete', then: ['family/profile-delete', { id: s.id }] }; render(); return true; }
    case 'f-pmove': await famPost('family/profile-move', { id: d.id, dir: Number(d.d) }); render(); return true;
    case 'f-lweek': fam.lunchWeek = d.d === '0' ? 0 : fam.lunchWeek + Number(d.d); render(); return true;
    case 'f-allkids': fam.showAllKids = !fam.showAllKids; render(); return true;
    case 'f-lunch': { const l = (fam.lunches[ymd(schoolWeek(fam.lunchWeek))] || []).find((x) => x.date === d.date && x.kids.includes(d.kid)); sheet = { kind: 'f-lunch', kid: d.kid, date: d.date, dish: l?.dish || '', has: !!l }; render(); return true; }
    case 'f-dish': { const el = document.getElementById('fdish'); if (el) el.value = d.v; sheet.dish = d.v; return true; }
    case 'f-lunch-save': case 'f-lunch-clear': {
      const s = sheet, dish = document.getElementById('fdish')?.value.trim() || '';
      sheet = null;
      if (d.act === 'f-lunch-save') await famPost('lunches/set', { lunches: [{ kid: s.kid, date: s.date, dish }] });
      else await famPost('lunches/clear', { kid: s.kid, dates: [s.date] });
      await loadLunches(fam.lunchWeek); render(); return true;
    }
  }
  return false;
}

function laterScreen(key) {
  const [title, step, text] = LATER[key];
  return `${header(title, '')}<div class="later"><div class="card"><h3>${step}</h3>${esc(text)}</div></div>`;
}

// Tap an event (Today or Calendar) for its details (v0.6.2): when, who, where, which calendar, notes.
function findEvent(id) {
  for (const data of Object.values(cal.weeks)) { const e = data?.events?.find((x) => String(x.id) === id); if (e) return { e, data }; }
  return null;
}
function whenText(e) {
  const day = (d) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  if (e.allDay) {
    const a = new Date(e.start.slice(0, 10) + 'T12:00'), b = addDays(new Date(e.end.slice(0, 10) + 'T12:00'), -1);
    return ymd(a) === ymd(b) || b < a ? `${day(a)} · all day` : `${day(a)} – ${day(b)} · all day`;
  }
  const s = new Date(e.start), en = new Date(e.end);
  const t = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (ymd(s) !== ymd(en)) return `${day(s)}, ${t(s)} – ${day(en)}, ${t(en)}`;
  return `${day(s)} · ${t(s)}${+s === +en ? '' : ` – ${t(en)}`}`;
}
function eventSheet(e, data) {
  const cs = colorsOf(data, e.who);
  const people = e.who.map((id) => catName(catOf(data, id))).filter(Boolean).join(', ');
  const row = (k, v) => v ? `<div class="row"><span>${k}</span><span>${v}</span></div>` : '';
  const where = e.location ? `<a class="maplink" href="https://maps.apple.com/?q=${encodeURIComponent(e.location)}" target="_blank" rel="noopener">${esc(e.location)}</a>` : '';
  return `<div class="sheet" data-act="sheet-close"><div class="card evsheet" data-stop>
    <div class="evhead"><div class="bar" style="${barStyle(cs)}"></div><div><h2>${esc(e.title)}</h2><div class="muted">${esc(whenText(e))}</div></div></div>
    ${row('Who', esc(people))}${row('Where', where)}${row('Calendar', esc(e.cal || ''))}
    ${e.notes ? `<div class="evnotes">${esc(e.notes)}</div>` : ''}
    <div class="btns"><button class="pill" data-act="sheet-x">Close</button></div></div></div>`;
}
function sheetHtml() {
  if (!sheet) return '';
  if (sheet.kind === 'timer') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>New timer</h3>
    <input id="tname" placeholder="What's it for? (Pasta, Oven…)" autocomplete="off">
    <div class="btns">${[1, 3, 5, 8, 10, 12, 15, 20, 30, 45, 60].map((m) => `<button class="pill" data-act="timer-start" data-min="${m}">${m} min</button>`).join('')}</div></div></div>`;
  if (sheet.kind === 'm-act') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${esc(sheet.t.name)}</h3><div class="muted">${esc(sheet.t.sub || '')}</div>
    <div class="stack"><button class="pill dark" data-act="m-do" data-how="play">▶ Play now</button><button class="pill" data-act="m-do" data-how="shuffle">🔀 Shuffle</button><button class="pill" data-act="m-do" data-how="next">⏭ Play next</button><button class="pill" data-act="m-do" data-how="add">＋ Add to queue</button><button class="pill" data-act="m-do" data-how="radio">📻 Radio: similar music</button></div></div></div>`;
  if (sheet.kind === 'event') return eventSheet(sheet.e, sheet.data);
  if (sheet.kind.startsWith('f-')) return familySheet();
  if (sheet.kind.startsWith('s-')) return setup.sheetHtml(sheet);
  return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>Add to Groceries</h3>
    <input id="gname" placeholder="Peanut butter" autocomplete="off"><div class="btns"><button class="pill" data-act="grocery-add">Add</button></div></div></div>`;
}

// ---- render ------------------------------------------------------------------------------------------------
// Taps on a tablet (v0.6.2: buttons felt unresponsive). The page used to be redrawn every second
// and on every HA state change, so a button was often replaced between the finger going down and lifting, and
// Safari dropped the tap. Now a redraw happens only when something on screen changed, and never mid-tap.
let lastHtml = '', fingerDown = false, pendingRender = false, fingerTimer = null;
function fingerUp() { clearTimeout(fingerTimer); fingerTimer = setTimeout(() => { fingerDown = false; if (pendingRender) { pendingRender = false; render(); } }, 400); }
stage.addEventListener('pointerdown', () => { fingerDown = true; clearTimeout(fingerTimer); fingerTimer = setTimeout(() => { fingerDown = false; }, 2500); }, { passive: true });
stage.addEventListener('pointerup', fingerUp, { passive: true });
stage.addEventListener('pointercancel', fingerUp, { passive: true });
const hassSent = new WeakMap(), hassAt = new WeakMap();
let hassTimer = null;
function render() {
  stage.className = `t-${phase()}`;
  const rail = TABS.filter(([k]) => tabOn(k)).map(([k, icon, name]) => `<div class="tab ${k === tab || (k === 'calendar' && tab === 'family') ? 'on' : ''}" data-act="tab" data-tab="${k}"><b>${icon}</b>${name}</div>`).join('');
  const conn = ha.connected ? '' : `<div class="conn">${ha.everConnected ? 'Reconnecting…' : 'Connecting…'}</div>`;
  if (tab === 'house' && C.houseView === 'map' && !cardsReady) {
    lastHtml = '';
    stage.innerHTML = `<div class="wrap"><div class="rail">${rail}${conn}</div><div class="main">${header('House', '')}<div class="frame"><div class="empty" style="padding:40px">Loading the house…</div></div></div></div>`;
    return;
  }
  if (tab === 'house' && C.houseView === 'map' && (houseView === 'power' ? powerOs() : houseOs())) {
    // The 3D map card keeps its own DOM between renders; only the shell around it is redrawn.
    // houseView: the map, or the Power diagram (opened from Today's Power row, with a way back to the map).
    const card = houseView === 'power' ? powerOs() : houseOs();
    if (!stage.querySelector('.frame') || stage.querySelector('.frame').firstElementChild !== card) {
      const sub = houseView === 'power' ? '<button class="pill" data-act="house-go" data-go="all">‹ House map</button>' : '';
      lastHtml = '';
      stage.innerHTML = `<div class="wrap"><div class="rail">${rail}${conn}</div><div class="main">${header(houseView === 'power' ? 'Power' : 'House', '')}<div class="frame${houseView === 'power' ? ' power' : ''}"></div></div></div>${sheetHtml()}`;
      const wx = stage.querySelector('.head .wx'); if (wx) wx.innerHTML = sub;
      stage.querySelector('.frame').appendChild(card);
    } else {
      const railEl = stage.querySelector('.rail');
      if (railEl.innerHTML !== rail + conn && !fingerDown) railEl.innerHTML = rail + conn;   // don't swap a button mid-tap
      const ck = stage.querySelector('.head .clock'); if (ck.textContent !== clock()) ck.textContent = clock();
    }
    // 1.0.6: give the card new states only when something changed, and at most about twice a second. The page redraws
    // every second, and handing the card a fresh copy each time made it rebuild the whole map every second.
    const hv = ha.hass;
    if (hassSent.get(card) !== hv) {
      const wait = 450 - (Date.now() - (hassAt.get(card) || 0));
      if (wait <= 0) { hassSent.set(card, hv); hassAt.set(card, Date.now()); card.hass = hv; }
      else if (!hassTimer) hassTimer = setTimeout(() => { hassTimer = null; schedule(); }, wait);
    }
    return;
  }
  const keep = document.activeElement && document.activeElement.id ? { id: document.activeElement.id, v: document.activeElement.value } : null;
  const html = `<div class="wrap"><div class="rail">${rail}${conn}</div><div class="main">${renderBody()}</div></div>${sheetHtml()}`;
  if (html === lastHtml) return;                     // nothing changed: leave the page (and any tap on it) alone
  if (fingerDown || setup.dragging()) { pendingRender = true; return; }  // a tap is in progress: redraw once it lands (see below)
  lastHtml = html;
  const scrollTop = stage.querySelector('.scroll')?.scrollTop || 0;
  stage.innerHTML = html;
  const sc = stage.querySelector('.scroll'); if (sc) sc.scrollTop = scrollTop;
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.v; el.focus(); } }
}
function renderBody() {
  if (tab === 'setup') return setup.wizardScreen();
  if (tab === 'settings') return setup.settingsScreen();
  if (tab === 'house') return setup.roomsScreen();
  return tab === 'today' ? todayScreen() : tab === 'calendar' ? calendarScreen() : tab === 'lists' ? listsScreen() : tab === 'music' ? musicScreen() : tab === 'recipes' ? recipesScreen() : tab === 'timers' ? timersScreen() : tab === 'family' ? familyScreen() : laterScreen(tab);
}
let queued = false;
function schedule() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (!sheet) render(); }); } }

// ---- taps --------------------------------------------------------------------------------------------------
stage.addEventListener('click', async (ev) => {
  lastTouch = Date.now();
  const pend = pendingRender;
  fingerDown = false; clearTimeout(fingerTimer); pendingRender = false;   // the tap landed: its own redraw can go now
  const el = ev.target.closest('[data-act]');
  if (!el) { if (pend) render(); return; }   // e.g. a tap on the floor plan editor, which asked for a redraw (0.11.10)
  if (el.dataset.act === 'sheet-close' && ev.target.closest('[data-stop]')) return;
  const d = el.dataset;
  if (d.act.startsWith('f-') && await familyTap(d)) return;
  if ((d.act.startsWith('s-') || d.act.startsWith('p-')) && await setup.tap(d)) return;
  switch (d.act) {
    case 'tab': tab = d.tab; if (tab === 'house') houseView = 'map'; if (tab === 'calendar') { cal.offset = 0; loadCalendar(0); } if (tab === 'lists') { lists.sel = null; await loadList(todoLists()[0]); } if (tab === 'music') massStale(); render(); break;
    case 'r-ask': chatSay(document.getElementById('rask')?.value.trim()); break;
    case 'r-suggest': chatSay(d.q); break;
    case 'r-say': { const el = document.getElementById('rsay'); const v = el?.value.trim(); if (v) { el.value = ''; chatSay(v); } break; }
    case 'r-quick': chatSay(d.q); break;
    case 'r-make': { const o = rec.chat[Number(d.t)]?.options?.[Number(d.i)]; if (o) makeFromChat(o); break; }
    case 'r-skip': if (!rec.busy) makeFromChat(null); break;
    case 'r-open': { const r = (rec.box || []).find((x) => x.id === d.id); if (r) { rec.cur = r; rec.step = 0; rec.have = new Set(); rec.msg = ''; rec.view = 'recipe'; render(); } break; }
    case 'r-home': rec.view = 'home'; rec.msg = ''; render(); break;
    case 'r-step': rec.step = Number(d.k); render(); break;
    case 'r-have': { const i = Number(d.i); rec.have.has(i) ? rec.have.delete(i) : rec.have.add(i); render(); break; }
    case 'r-save': { const r = await postJson('recipes/save', { recipe: rec.cur }).catch(() => ({})); if (r.recipe) { rec.cur = r.recipe; rec.msg = 'Saved to the recipe box'; await loadBox(); } else rec.msg = r.error || 'Could not save'; render(); break; }
    case 'r-delete': await postJson('recipes/delete', { id: rec.cur.id }).catch(() => ({})); rec.view = 'home'; rec.msg = ''; await loadBox(); render(); break;
    case 'r-groceries': {
      if (!st(C.groceries)) { rec.msg = 'The grocery list isn\'t set up in HA yet'; render(); break; }
      const items = rec.cur.ingredients.filter((_, i) => !rec.have.has(i)).map((g) => g.item);
      for (const item of items) await ha.callService('todo', 'add_item', { entity_id: C.groceries, item: item.charAt(0).toUpperCase() + item.slice(1) });
      rec.cur.ingredients.forEach((_, i) => rec.have.add(i));
      rec.msg = `Added ${items.length} to Groceries`; await loadGroceries(); render(); break;
    }
    case 'm-sel': if (!ev.target.closest('button')) { music.sel = d.id; render(); } break;
    case 'm-media': ha.callService('media_player', d.svc, { entity_id: musicSel() }); break;
    case 'm-vol': {
      const v = st(d.id)?.attributes.volume_level;
      if (typeof v === 'number') ha.callService('media_player', 'volume_set', { entity_id: d.id, volume_level: Math.min(1, Math.max(0, Math.round((v + Number(d.d)) * 100) / 100)) });
      break;
    }
    case 'm-fav': { const f = music.favs?.[Number(d.i)]; if (f) ha.callService('media_player', 'play_media', { entity_id: musicSel(), media_content_id: f.media_content_id, media_content_type: f.media_content_type }); break; }
    case 'm-join': ha.callService('media_player', 'join', { entity_id: musicSel(), group_members: [d.id] }); break;
    case 'm-unjoin': ha.callService('media_player', 'unjoin', { entity_id: d.id }); break;
    case 'm-search': { const q = document.getElementById('msearch')?.value.trim(); if (q) massSearch(q); break; }
    case 'm-search-view': mass.view = 'search'; render(); document.getElementById('msearch')?.focus(); break;
    case 'm-fav-view': mass.view = 'fav'; mass.nav = []; render(); break;
    case 'm-who': if (d.u && d.u !== mass.who) setWho(d.u); break;
    case 'm-svc': { const sv = mass.services?.[Number(d.i)]; if (sv) { mass.view = 'browse'; mass.nav = [sv]; render(); } break; }
    case 'm-open': {
      const here = mass.nav[mass.nav.length - 1], c = mass.tree[here?.id]?.children?.[Number(d.i)];
      if (c) { mass.nav.push({ id: c.media_content_id, type: c.media_content_type, title: c.title }); render(); }
      break;
    }
    case 'm-back': mass.nav.pop(); render(); break;
    case 'm-bplay': { const t = massTarget({ list: 'browse', i: d.i }); if (t) massPlay(t, 'play'); break; }
    case 'm-play': { const t = massTarget(d); if (t) massPlay(t, 'play'); break; }
    case 'm-more': { const t = massTarget(d); if (t) { sheet = { kind: 'm-act', t }; render(); } break; }
    case 'm-do': { const t = sheet?.t; sheet = null; render(); if (t) massPlay(t, d.how); break; }
    case 'm-sort': mass.sort = d.k; localStorage.setItem('hc.musicSort', d.k); render(); break;
    case 'm-refresh': massStale(true); massNote('Looking for new music…'); break;
    case 'm-queue-view': mass.view = 'queue'; mass.nav = []; loadQueue(true); render(); break;
    case 'q-play': queueDo('play_queue_item', { queue_item_id: d.q }); break;
    case 'q-move': queueDo('move_queue_item', { queue_item_id: d.q, shift: Number(d.d) }); break;
    case 'q-del': queueDo('remove_queue_item', { queue_item_id: d.q }); break;
    case 'm-shuffle': ha.callService('media_player', 'shuffle_set', { entity_id: musicSel(), shuffle: !st(musicSel())?.attributes.shuffle }); break;
    case 'm-repeat': { const cur = st(musicSel())?.attributes.repeat || 'off'; ha.callService('media_player', 'repeat_set', { entity_id: musicSel(), repeat: { off: 'all', all: 'one', one: 'off' }[cur] || 'off' }); break; }
    case 'list-open': lists.sel = d.eid; await loadList(d.eid); render(); break;
    case 'list-toggle': {
      const it = (lists.items[d.eid] || []).find((i) => i.uid === d.uid);
      if (it) { await ha.callService('todo', 'update_item', { entity_id: d.eid, item: it.uid, status: it.status === 'completed' ? 'needs_action' : 'completed' }); await loadList(d.eid); render(); }
      break;
    }
    case 'list-add': {
      const el = document.getElementById('litem'), item = el?.value.trim();
      if (item && lists.sel) { await ha.callService('todo', 'add_item', { entity_id: lists.sel, item }); el.value = ''; await loadList(lists.sel); render(); }
      break;
    }
    case 'list-clear': if (lists.sel) { await ha.callService('todo', 'remove_completed_items', { entity_id: lists.sel }); await loadList(lists.sel); render(); } break;
    case 'list-aisle': lists.byAisle = !lists.byAisle; render(); break;
    case 'timer-plus': { const t = st(d.id); if (t) ha.callService('timer', 'start', { entity_id: d.id, duration: timerLeft(t) + Number(d.secs) }); break; }
    case 'timer-pause': { const t = st(d.id); if (t) ha.callService('timer', t.state === 'paused' ? 'start' : 'pause', { entity_id: d.id }); break; }
    case 'timer-quick': startTimer(Number(d.min), ''); break;
    case 'house-go':   // a Today House row, or Power's way back: open the House tab on that place
      tab = 'house';
      if (C.houseView !== 'map') { render(); break; }
      houseView = d.go === 'power' ? 'power' : 'map';
      if (houseView === 'map' && cardsReady) houseOs().showFilter(d.go);
      render(); break;
    case 'cal-only': {   // checkboxes (v0.5.4): Everyone checks or clears them all; a profile toggles on its own
      const all = calCats(calData(cal.offset)).map((c) => String(c.id));
      if (!d.id) cal.only = cal.only ? null : new Set();      // Everyone: on = all checked (null), off = none
      else {
        const on = cal.only ? new Set(cal.only) : new Set(all);   // from Everyone: start with every profile checked
        on.has(d.id) ? on.delete(d.id) : on.add(d.id);
        cal.only = all.every((id) => on.has(id)) ? null : on;  // every profile checked again = Everyone
      }
      saveCalOnly(); render(); break;
    }
    case 'cal-week': cal.offset = d.d === '0' ? 0 : cal.offset + Number(d.d); render(); loadCalendar(cal.offset); break;
    case 'scene': ha.callService('scene', 'turn_on', { entity_id: d.id }); break;
    case 'lock-all': ha.callService('lock', 'lock', { entity_id: C.locks.map(([id]) => id).filter((id) => ok(st(id))) }); break;
    case 'media': ha.callService('media_player', d.svc, { entity_id: C.kitchenSpeaker }); break;
    case 'vol': {
      const v = st(C.kitchenSpeaker)?.attributes.volume_level;
      if (typeof v === 'number') ha.callService('media_player', 'volume_set', { entity_id: C.kitchenSpeaker, volume_level: Math.min(1, Math.max(0, Math.round((v + Number(d.d)) * 100) / 100)) });
      break;
    }
    case 'timer-add': {
      // timer.change can't go past the time a timer started with, so adding time restarts it with the new total.
      const first = C.timers.map(st).filter((s) => s && s.state === 'active').sort((a, b) => timerLeft(a) - timerLeft(b))[0];
      if (first) ha.callService('timer', 'start', { entity_id: first.entity_id, duration: timerLeft(first) + Number(d.secs) });
      break;
    }
    case 'timer-cancel': ha.callService('timer', 'cancel', { entity_id: d.id }); setTimerLabel(d.id, ''); break;
    case 'timer-new': sheet = { kind: 'timer' }; render(); setTimeout(() => document.getElementById('tname')?.focus(), 50); break;
    case 'timer-start': {
      const label = document.getElementById('tname')?.value.trim() || '';
      startTimer(Number(d.min), label);
      sheet = null; render(); break;
    }
    case 'grocery-new': sheet = { kind: 'grocery' }; render(); setTimeout(() => document.getElementById('gname')?.focus(), 50); break;
    case 'grocery-add': {
      const item = document.getElementById('gname')?.value.trim();
      if (item) await ha.callService('todo', 'add_item', { entity_id: C.groceries, item });
      sheet = null; await loadGroceries(); render(); break;
    }
    case 'grocery-toggle': {
      const it = groceries.find((i) => i.uid === d.uid);
      if (it) { await ha.callService('todo', 'update_item', { entity_id: C.groceries, item: it.uid, status: it.status === 'completed' ? 'needs_action' : 'completed' }); await loadGroceries(); render(); }
      break;
    }
    case 'sheet-close': case 'sheet-x': sheet = null; render(); break;
    case 'ev': { const f = findEvent(d.id); if (f) { sheet = { kind: 'event', ...f }; render(); } break; }
  }
});
stage.addEventListener('keydown', (ev) => {
  lastTouch = Date.now();
  if (ev.key !== 'Enter') return;
  if (ev.target.id === 'gname') stage.querySelector('[data-act="grocery-add"]')?.click();
  if (ev.target.id === 'rask') stage.querySelector('[data-act="r-ask"]')?.click();
  if (ev.target.id === 'rsay') stage.querySelector('[data-act="r-say"]')?.click();
  if (ev.target.id === 'litem') stage.querySelector('[data-act="list-add"]')?.click();
  if (ev.target.id === 'msearch') stage.querySelector('[data-act="m-search"]')?.click();
  if (ev.target.id === 'flink') stage.querySelector('[data-act="f-link-save"]')?.click();
  if (ev.target.id === 'fdish') stage.querySelector('[data-act="f-lunch-save"]')?.click();
  if (ev.target.id === 'fname' && sheet?.kind === 'f-rename') stage.querySelector('[data-act="f-rename-save"]')?.click();
  if (ev.target.id === 'tname') stage.querySelector('[data-act="timer-start"][data-min="10"]')?.click();
});
addEventListener('pointerdown', () => { lastTouch = Date.now(); keepAwake(); }, { passive: true });

// ---- data that isn't a state: the grocery items, today's forecast -------------------------------------------
async function loadGroceries() {
  if (!st(C.groceries)) return;
  try { groceries = (await ha.callWS({ type: 'todo/item/list', entity_id: C.groceries })).items || []; lists.items[C.groceries] = groceries; } catch { /* keep the last list */ }
}
async function loadForecast() {
  if (ha.dev || !st(C.weather)) return;
  try {
    const r = await ha.callWS({ type: 'call_service', domain: 'weather', service: 'get_forecasts', service_data: { type: 'daily' }, target: { entity_id: C.weather }, return_response: true });
    forecast = r.response[C.weather].forecast[0] || null;
  } catch { forecast = null; }
}

// ---- keep the screen on (Safari 18.4+ allows it in home-screen apps) ---------------------------------------
let lock = null;
async function keepAwake() {
  if (lock || !('wakeLock' in navigator)) return;
  try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { /* needs a tap first */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); wake(); } else hiddenAt = Date.now(); });

// ---- waking up (1.0.7) -------------------------------------------------------------------------------------
// iPadOS freezes the page while the screen is off, so nothing refreshed in the background. The moment the page is
// shown again: check the connection to Home Assistant (reconnect straight away if it died), and re-read everything
// that is only read on a timer. The last few wakes are timed (Settings > Connection) so a slow one can be pinned down.
let lastWake = 0, hiddenAt = 0, lastSeen = Date.now();
async function wake(gapMs) {
  if (ha.dev || Date.now() - lastWake < 2000) return;
  lastWake = Date.now();
  const gap = gapMs ?? Date.now() - (hiddenAt || lastSeen); hiddenAt = 0;
  if (gap < 15000) return;   // just a tab switch: nothing went stale
  const t = performance.now();
  const checked = ha.wake();
  loadCalendar(0, true); if (cal.offset) loadCalendar(cal.offset, true);
  loadForecast().then(schedule);
  massStale(true);
  const timing = ha.timing;
  await checked;
  const once = () => { loadGroceries().then(schedule); if (tab === 'lists' && lists.sel) loadList(lists.sel).then(schedule); };
  if (ha.connected) once(); else ha.addEventListener('reconnected', once, { once: true });
  const done = () => requestAnimationFrame(() => { if (timing) { timing.paintMs = Math.round(performance.now() - t); timing.away = Math.round(gap / 1000); } schedule(); });
  if (ha.connected && timing?.phase !== 'reconnecting') done(); else ha.addEventListener('reconnected', done, { once: true });
}
// "How long was the page asleep": the clock keeps ticking once a second while it runs, and stops while it is frozen.
setInterval(() => { const stalled = Date.now() - lastSeen > 15000; if (stalled && !hiddenAt) wake(Date.now() - lastSeen); lastSeen = Date.now(); }, 1000);   // timers pause while asleep; a long gap means it was
addEventListener('pageshow', (e) => { if (e.persisted) { lastSeen = 0; hiddenAt = 0; wake(); } });
addEventListener('online', () => { lastSeen = 0; hiddenAt = 0; wake(); });
setInterval(() => { if (document.visibilityState === 'visible') ha.heartbeat(); }, 20000);

// ---- start -------------------------------------------------------------------------------------------------
const setup = setupModule({ ha, esc, header, render, schedule, postJson, houseOs, stage,
  famProfiles, famCalendars, famReady: () => !!fam.data, famData: () => fam.data, loadFamily,
  addPerson: (name) => famPost('family/profile', { name, color: PALETTE[((fam.data?.profiles || []).length + 1) % PALETTE.length], person: true }),
  setTab: (t) => { tab = t; }, getSheet: () => sheet, setSheet: (x) => { sheet = x; },
  recipesChanged: () => { rec.box = null; } });
// First-run setup opens by itself in the HA sidebar (not on tablets, which run on the first guess meanwhile).
const openSetup = () => { if (setup.needsSetup() && setup.S.ingress && tab === 'today' && !q.get('tab')) tab = 'setup'; };
let lastTodoState = null, lastListState = null;
ha.addEventListener('change', () => {
  if (setup.ensure()) { openSetup(); loadGroceries().then(schedule); loadForecast().then(schedule); }
  const t = st(C.groceries)?.state;
  if (t !== lastTodoState) { lastTodoState = t; loadGroceries().then(schedule); }
  const sel = lists.sel && st(lists.sel)?.state;
  if (tab === 'lists' && lists.sel && lists.sel !== C.groceries && sel !== lastListState) { lastListState = sel; loadList(lists.sel).then(schedule); }
  schedule();
});
const q = new URLSearchParams(location.search);
if (q.get('tab')) tab = q.get('tab');
if (q.get('fview')) fam.view = q.get('fview');   // dev preview: open Family settings on a view
if (q.get('list')) lists.sel = q.get('list');
fit();
// 0.9.11: draw straight away. The House cards load in the background, and a slow or failed load no longer leaves
// a blank page (the page used to wait for both before drawing anything).
// The 3D map and Power cards are optional: a build without them shows room cards or the floor plan. They (and any other
// .js card) come from the custom cards folder on the server (Settings > Rooms), read fresh on every page load. The
// file's change time goes in the address, so an edited card isn't taken from the browser's cache.
async function loadCards() {
  let info = null;
  try { info = await (await fetch('cards-info', { cache: 'no-store' })).json(); } catch {}
  const v = new Map((info?.files || []).map((f) => [f.name, f.v]));
  const names = [...new Set(['house-os-card.js', 'house-os-power-card.js', ...v.keys()])];
  const results = await Promise.race([
    Promise.all(names.map((n) => import(`./src/${n}${v.has(n) ? `?v=${v.get(n)}` : ''}`).then(() => ({ name: n, ok: true }), (e) => ({ name: n, ok: false, error: String(e?.message || e) })))),
    new Promise((r) => setTimeout(() => r([]), 8000)),   // a card that never answers can't hold the page up
  ]);
  cardsReady = true; setup.cardsLoaded(info, results); lastHtml = ''; render();
}
loadCards();
await setup.load();
if (tab === 'timers' && !C.showTimers) tab = 'today';
openSetup();
render();
ha.start();
await loadGroceries(); await loadForecast(); await loadCalendar(0);
if (tab === 'lists') await loadList(lists.sel || todoLists()[0]);
render();
setInterval(() => {
  if (tab !== 'today' && tab !== 'setup' && !(tab === 'recipes' && rec.view !== 'home') && Date.now() - lastTouch > (tab === 'family' || tab === 'settings' ? 600 : C.idleSeconds) * 1000 && !q.get('tab')) { tab = 'today'; sheet = null; cal.offset = 0; }
  if (!calData(0)) loadCalendar(0);           // a new day: load the week that starts today
  if (!sheet) render();
}, 1000);
setInterval(loadForecast, 30 * 60 * 1000);
setInterval(() => { loadCalendar(0, true); if (cal.offset) loadCalendar(cal.offset, true); }, 10 * 60 * 1000);
console.log(`hub v${VERSION}`);
