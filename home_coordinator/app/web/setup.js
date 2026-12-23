// Setup (0.10.0): the Settings tab, first-run setup, the Recipes key card, the timers switch, and the House tab's
// room list for homes without a 3D map. Everything Home Coordinator shows comes from here instead of entity ids in the code.
//
// - detect() makes a first guess from Home Assistant: thermostats, speakers, locks, garage doors, to-do lists, areas.
// - The Settings tab changes it, one section per chip; each change is saved to the server (/settings) a moment later.
// - First-run setup (tab 'setup') walks the same sections in order, with people and calendars from Family settings,
//   and opens by itself in the Home Assistant sidebar until it's finished. Tablets run on the first guess meanwhile.
import { CONFIG as C, applySettings } from './config.js';
import { planModule } from './plan.js';

const SECTIONS = [['rooms', 'Rooms'], ['speakers', 'Speakers'], ['climate', 'Climate'], ['doors', 'Doors & power'], ['lists', 'Lists'], ['features', 'Features'], ['connection', 'Connection']];
const STEPS = [
  ['welcome', 'Welcome'], ['rooms', 'Rooms'], ['people', 'People'], ['calendars', 'Calendars'], ['speakers', 'Speakers'],
  ['climate', 'Climate'], ['doors', 'Doors'], ['lists', 'Lists'], ['features', 'Features'], ['done', 'Done'],
];
const KEY_LINKS = { anthropic: 'https://console.anthropic.com/settings/keys', openai: 'https://platform.openai.com/api-keys', google: 'https://aistudio.google.com/apikey' };
const FEATURES = [
  ['house', 'House', 'Rooms, lights and scenes.'],
  ['calendar', 'Calendar', 'The family calendar from the calendar links you add under People and Calendars.'],
  ['music', 'Music', 'Play and group speakers. With Music Assistant, search and browse your streaming services too.'],
  ['lists', 'Lists', 'Every Home Assistant to-do list, with groceries sorted by aisle.'],
  ['recipes', 'Recipes', 'An AI cookbook: say what you feel like, pick a dish, cook from step cards. Needs an AI key.'],
  ['timers', 'Kitchen timers', 'Three named timers on Today. Turning this on creates the timer helpers in Home Assistant.'],
  ['lunches', 'Hot lunches', 'Mark school hot-lunch days per kid; they show on Today and Calendar.'],
];

export function setupModule(ctx) {
  const { ha, esc, header, render, schedule } = ctx;
  const st = (id) => ha.states[id];
  const plan = planModule({ ha, esc, render, header, settings: () => S.s, changed: () => { S.s.houseView = 'plan'; changed(); }, setSheet: ctx.setSheet, done: () => render(), postJson: ctx.postJson, areaOf: (id) => areaId(id), usable: (id) => usable(id) });
  if (ctx.stage) plan.attach(ctx.stage);
  const S = { s: null, setupDone: true, loaded: false, recipes: null, providers: {}, ingress: false, view: 'rooms', step: 0,
    msg: '', keyProvider: 'anthropic', keyMsg: '', keyBusy: false, timerMsg: '', saveTimer: null, saving: false };

  // ---- loading and saving ---------------------------------------------------------------------------------------
  async function load() {
    try {
      const r = await (await fetch('settings', { cache: 'no-store' })).json();
      Object.assign(S, { s: r.settings, setupDone: !!r.setupDone, recipes: r.recipes, providers: r.providers || {}, ingress: !!r.ingress, loaded: true });
      if (S.recipes) S.keyProvider = S.recipes.provider;
    } catch { S.loaded = true; S.s = null; S.setupDone = false; }
    if (S.s) applySettings(S.s);
    return S;
  }
  // No saved settings yet: guess from Home Assistant once it's connected (not saved until something changes).
  function ensure() {
    if (S.s || !ha.connected || !Object.keys(ha.states).length) return false;
    S.s = detect(); applySettings(S.s); S.guessed = true;
    return true;
  }
  // The 3D map card loads after the first draw (0.9.11); a guess made before it loaded couldn't offer the map.
  function cardsLoaded(info, results) { S.cardsInfo = info || null; S.cardsResults = results || []; if (S.guessed && mapFits() && S.s.houseView !== 'map') { S.s.houseView = 'map'; applySettings(S.s); } }
  function changed() {
    S.guessed = false; S.edits = (S.edits || 0) + 1;
    applySettings(S.s);
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(() => save(), 600);
    render();
  }
  async function save(extra = {}) {
    clearTimeout(S.saveTimer);
    S.saving = true;
    const edits = S.edits;
    try {
      const r = await ctx.postJson('settings', { settings: S.s, ...extra });
      // Take the server's checked copy only if nothing changed while it was saving (a floor plan picture can land
      // meanwhile; replacing S.s then would drop it).
      if (r.ok === false) S.msg = r.error || "Couldn't save."; else { S.msg = ''; if (r.settings && S.edits === edits) { S.s = r.settings; applySettings(S.s); } if ('setupDone' in r) S.setupDone = r.setupDone; }
    } catch { S.msg = "Couldn't reach the Home Coordinator server to save."; }
    S.saving = false; schedule();
  }

  // ---- what Home Assistant has --------------------------------------------------------------------------------------
  const ent = (id) => ha.entities[id] || {};
  const areaId = (id) => ent(id).area_id || ha.devices[ent(id).device_id]?.area_id || null;
  const areaName = (a) => ha.areas.find((x) => x.area_id === a)?.name || '';
  const fname = (id) => String(st(id)?.attributes?.friendly_name || id).trim();
  const usable = (id) => !ent(id).hidden && !ent(id).category;
  const of = (domain, test = () => true) => Object.keys(ha.states).filter((id) => id.startsWith(domain + '.') && usable(id) && test(st(id), id))
    .sort((a, b) => fname(a).localeCompare(fname(b)));
  const dc = (s) => s.attributes.device_class;
  const isMass = (id) => st(id)?.attributes?.mass_player_type !== undefined || ent(id).platform === 'music_assistant';
  const isGroup = (s) => Array.isArray(s.attributes.entity_id);
  // Music Assistant shows each speaker a second time (media_player.x_2 beside media_player.x). Its copy is the one
  // Home Coordinator plays through, so it gets the native player's room and name, and the native one isn't listed (0.11.6).
  const baseId = (id) => id.replace(/_\d+$/, '');
  function twinOf(id) {
    if (!isMass(id)) return null;
    const dev = ent(id).device_id, name = fname(id).toLowerCase();
    return of('media_player', (s, n) => !isMass(n)).find((n) => (dev && ent(n).device_id === dev) || baseId(n) === baseId(id) || fname(n).toLowerCase() === name) || null;
  }
  const playerArea = (id) => areaId(id) || (twinOf(id) && areaId(twinOf(id))) || null;
  function playerName(id) {
    const n = fname(id);
    if (!/^unnamed( room)?$/i.test(n)) return n;
    const t = twinOf(id);
    return (t && !/^unnamed/i.test(fname(t)) && fname(t)) || areaName(playerArea(id)) || n;
  }
  // [listed, others]: with Music Assistant, its players are the speakers; players it doesn't cover (TVs, consoles)
  // go under "Show other players". Without it, every player is listed.
  function playerGroups() {
    const all = of('media_player');
    if (!all.some(isMass)) return [all, []];
    const mass = all.filter(isMass), twins = new Set(mass.map(twinOf).filter(Boolean));
    return [mass.sort((a, b) => playerName(a).localeCompare(playerName(b))), all.filter((id) => !isMass(id) && !twins.has(id))];
  }
  const garageLike = () => [...of('cover', (s) => ['garage', 'gate'].includes(dc(s))), ...of('binary_sensor', (s) => dc(s) === 'garage_door')];
  const doorSensors = () => of('binary_sensor', (s) => ['garage_door', 'door', 'opening'].includes(dc(s)));
  const outageLike = () => of('binary_sensor', (s, id) => /grid|outage|power/i.test(id) || dc(s) === 'power' || dc(s) === 'problem' && /power|grid/i.test(id));
  const batteries = () => of('sensor', (s) => dc(s) === 'battery');
  const mapFits = () => !!customElements.get('house-os-card')?.fits?.(ha.states);

  function detect() {
    const climates = of('climate');
    const players = of('media_player');
    const massOn = players.some(isMass);
    // With Music Assistant, its players are the speakers (each Sonos shows up twice in HA otherwise).
    const speakers = playerGroups()[0].map((id) => [id, playerName(id)]);
    const where = (re) => speakers.find(([id]) => re.test(areaName(playerArea(id)) + ' ' + playerName(id)) && dc(st(id)) !== 'tv');
    const kitchen = where(/kitchen/i) || where(/living|family|great/i) || speakers.find(([id]) => dc(st(id)) !== 'tv');
    const todos = of('todo');
    const groceries = todos.find((id) => id === 'todo.shopping_list') || todos.find((id) => /grocer|shopping/i.test(fname(id))) || todos[0] || null;
    const weathers = of('weather');
    return {
      weather: weathers.find((id) => id === 'weather.forecast_home') || weathers[0] || null,
      inside: climates.find((id) => typeof st(id).attributes.current_temperature === 'number') || null,
      climates,
      speakers, mainSpeaker: (kitchen || speakers[0] || [])[0] || null, sonos: [],
      locks: of('lock').map((id) => [id, fname(id)]),
      garage: garageLike().map((id) => [id, fname(id)]),
      grid: outageLike().find((id) => /grid_outage|power_outage/.test(id)) || null, battery: null,
      groceries, lists: null,
      rooms: ha.areas.map((a) => a.area_id),
      houseView: mapFits() ? 'map' : 'rooms',
      features: { house: true, calendar: true, music: players.length > 0, lists: todos.length > 0, recipes: !!S.recipes, timers: false, lunches: false },
      timers: [], idleSeconds: 120,
    };
  }

  // ---- pickers ----------------------------------------------------------------------------------------------------
  const sub = (id) => [areaName(areaId(id)), isMass(id) ? 'Music Assistant' : '', id].filter(Boolean).join(' · ');
  const NAMED = ['speakers', 'locks', 'garage'];
  function isOn(key, id) {
    if (key === 'rooms') return !S.s.rooms.length || S.s.rooms.includes(id);
    if (key === 'lists') return S.s.lists === null || S.s.lists.includes(id);
    if (NAMED.includes(key)) return S.s[key].some((p) => p[0] === id);
    return (S.s[key] || []).includes(id);
  }
  const nameIn = (key, id) => (S.s[key].find((p) => p[0] === id) || [])[1];
  function multi(key, list, { rename = false, label = fname, subText = sub } = {}) {
    if (!list.length) return '<p class="fine">Home Assistant doesn\'t have any of these yet.</p>';
    return `<div class="spick">${list.map((id) => {
      const on = isOn(key, id);
      const shown = rename && on ? nameIn(key, id) || label(id) : label(id);
      return `<div class="srow ${on ? 'on' : ''}" data-act="s-multi" data-k="${key}" data-id="${esc(id)}"><span class="cb"></span><span class="sname"><b>${esc(shown)}</b><span class="muted">${esc(subText(id))}</span></span>${rename && on ? `<button class="pill sm" data-act="s-rename" data-k="${key}" data-id="${esc(id)}">Rename</button>` : ''}</div>`;
    }).join('')}</div>`;
  }
  function single(key, list, { optional = true, label = fname, subText = sub, empty = '' } = {}) {
    if (!list.length) return empty || '<p class="fine">Nothing to pick from in Home Assistant yet.</p>';
    return `<div class="spick">${list.map((id) => `<div class="srow radio ${S.s[key] === id ? 'on' : ''}" data-act="s-one" data-k="${key}" data-id="${esc(id)}" data-opt="${optional ? 1 : 0}"><span class="cb"></span><span class="sname"><b>${esc(label(id))}</b><span class="muted">${esc(subText(id))}</span></span></div>`).join('')}</div>`;
  }
  const block = (title, hint, body) => `<div class="sblock"><h4>${esc(title)}</h4>${hint ? `<p class="shint">${hint}</p>` : ''}${body}</div>`;

  // ---- sections ---------------------------------------------------------------------------------------------------
  // The House tab's look (0.11.7): one picture card per choice, saying what each is, then only the settings for the
  // one picked. The floor plan is always offered (picking it with nothing drawn opens the editor); the 3D map only
  // where its card fits this house.
  const VIEW_PICS = {
    rooms: '<svg viewBox="0 0 120 64"><rect x="4" y="4" width="34" height="26" rx="5"/><rect x="43" y="4" width="34" height="26" rx="5" class="lit"/><rect x="82" y="4" width="34" height="26" rx="5"/><rect x="4" y="34" width="34" height="26" rx="5"/><rect x="43" y="34" width="34" height="26" rx="5"/><rect x="82" y="34" width="34" height="26" rx="5" class="lit"/></svg>',
    plan: '<svg viewBox="0 0 120 64"><rect x="10" y="4" width="46" height="34"/><rect x="56" y="4" width="54" height="22" class="lit"/><rect x="56" y="26" width="28" height="34"/><rect x="84" y="26" width="26" height="34"/><rect x="10" y="38" width="46" height="22"/></svg>',
    map: '<svg viewBox="0 0 120 64"><path d="M60 6 106 24 60 42 14 24Z" class="lit"/><path d="M14 24v18l46 18V42Z"/><path d="M106 24v18L60 60V42Z"/></svg>',
  };
  // The custom cards folder (1.0.4): where your own House map cards are read from, fresh on every page load.
  function cardsBlock() {
    const i = S.cardsInfo, dir = S.s.cardsDir || '', shown = dir || i?.defaultDir || '';
    const res = new Map((S.cardsResults || []).map((r) => [r.name, r]));
    const note = !i ? 'Not checked yet.'
      : i.error ? `<b>${esc(i.error)}</b>`
      : !i.dir ? 'No folder is set.'
      : !i.exists ? `There is no folder at <code>${esc(i.dir)}</code> yet. Create it (the Pi's Terminal &amp; SSH app can: <code>mkdir -p ${esc(i.dir)}</code>), put your card files in it, then press Reload.`
      : !i.files.length ? `Looking in <code>${esc(i.dir)}</code>. No .js files in it yet.`
      : `Looking in <code>${esc(i.dir)}</code>:<ul class="clist">${i.files.map((f) => { const r = res.get(f.name); return `<li>${esc(f.name)} <span class="muted">${r ? (r.ok ? '✓ loaded' : '✗ ' + esc(r.error || "couldn't load")) : ''}</span></li>`; }).join('')}</ul>`;
    return block('Custom cards folder', `Your own House map cards (such as <code>house-os-card.js</code>) are read from this folder every time the page loads, so changing a file needs no update. It must be inside <code>/share</code>. Only put files here that you trust: they run inside this page.`,
      `<div class="askrow"><input id="scardsdir" value="${esc(dir)}" placeholder="${esc(i?.defaultDir || '/share/…/cards')}" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="pill dark" data-act="s-cardsdir">Save and reload</button></div>`
      + `<div class="shint">${note}</div><div class="btns"><button class="pill" data-act="s-cardsreload">Reload</button>${dir ? '<button class="pill" data-act="s-cardsdefault">Use the default folder</button>' : ''}</div>`);
  }
  function roomsSection() {
    const v = S.s.houseView, fits = mapFits() || v === 'map';
    const drawn = plan.hasPlan();
    const opts = [
      ['rooms', 'Room cards', 'A card for each room with buttons for its lights. Works straight away, nothing to draw.'],
      ['plan', 'Floor plan', `A flat map of your home that you draw here or load from a picture. Rooms glow when their lights are on; tap one for its lights.${drawn ? '' : ' Not drawn yet.'}`],
      ...(fits ? [['map', '3D map', 'The detailed 3D model made for this house, with lights, climate, doors and power.']] : []),
    ];
    const cards = opts.map(([k, n, text]) => `<button class="vopt ${v === k ? 'on' : ''}" data-act="s-house" data-v="${k}">${VIEW_PICS[k]}<span class="vname"><b>${n}</b>${v === k ? '<i>✓ Picked</i>' : ''}</span><span class="muted">${text}</span></button>`).join('');
    const views = block('How the House tab shows your rooms', 'Pick one. You can switch any time.', `<div class="vopts">${cards}</div>`);
    if (v === 'map') return views + cardsBlock() + block('3D map', 'Home Coordinator found the 3D model made for this house and picked it, so there is nothing to set up here. To use your own drawing or room cards instead, pick Floor plan or Room cards above.', '');
    if (v === 'plan') return views + (plan.started() && !drawn ? '<p class="shint">Until a room is drawn, the House tab keeps showing room cards.</p>' : '') + plan.editor() + cardsBlock();
    const areas = ha.areas.slice().sort((a, b) => a.name.localeCompare(b.name));
    const counts = (a) => { const n = Object.keys(ha.states).filter((id) => id.startsWith('light.') && areaId(id) === a && !isGroup(st(id))).length; return n ? `${n} light${n > 1 ? 's' : ''}` : 'No lights'; };
    return views + cardsBlock() + block('Rooms that get a card', 'Rooms are Home Assistant areas. To add or rename one, go to Home Assistant\'s Settings &gt; Areas, labels &amp; zones, and put devices in it. It shows up here on its own.',
      areas.length ? multi('rooms', areas.map((a) => a.area_id), { label: areaName, subText: counts }) : '<p class="fine">Home Assistant has no areas yet. Add some under Settings &gt; Areas, labels &amp; zones.</p>');
  }
  function speakersSection() {
    const [players, others] = playerGroups();
    const chosen = S.s.speakers.map(([id]) => id).filter((id) => st(id));
    const psub = (id) => [areaName(playerArea(id)), id].filter(Boolean).join(' · ');
    const extra = S.s.speakers.map(([id]) => id).filter((id) => others.includes(id));   // ticked "other" players stay visible
    const shown = S.showOther ? others : extra;
    const more = others.length ? `<div class="btns"><button class="pill" data-act="s-other">${S.showOther ? 'Hide other players' : `Show other players (${others.length})`}</button></div>` : '';
    return block('Speakers and TVs', 'Ticked ones are listed on Music and Today. Rename one to what your family calls it.',
        multi('speakers', players, { rename: true, label: playerName, subText: psub }) + (shown.length ? `<div style="height:8px"></div>${multi('speakers', shown, { rename: true, label: playerName, subText: psub })}` : '') + more)
      + block('Speaker on the Today screen', '', single('mainSpeaker', chosen, { optional: false, label: (id) => nameIn('speakers', id) || playerName(id), subText: psub }))
      + (of('media_player').some(isMass) ? block('Music Assistant user (optional)', 'Music Assistant keeps favorites per user. Type the user name whose favorites Music shows. Leave it empty to use the first user.',
        `<div class="askrow"><input id="smuser" value="${esc(S.s.musicUser || '')}" placeholder="Music Assistant user name" autocomplete="off" autocapitalize="off"><button class="pill dark" data-act="s-muser">Save</button></div>`) : '');
  }
  function climateSection() {
    // No weather.* yet (0.11.8): say how to add one. Met.no is free and needs no account; it makes weather.forecast_home,
    // which shows up here by itself once added (new states arrive over the open connection).
    const addMet = S.ingress ? '<div class="btns"><a class="pill dark" href="/config/integrations/dashboard/add?domain=met" target="_top">Add Met.no in Home Assistant ›</a></div>' : '';
    const noWeather = `<p class="shint">Home Assistant has no weather service yet. Add one: Settings &gt; Devices &amp; services &gt; Add integration &gt; Meteorologisk institutt (Met.no). It's free and needs no account. Then come back here and pick it.</p>${addMet}`;
    return block('Weather', 'Shown beside the clock.', single('weather', of('weather'), { empty: noWeather }))
      + block('Thermostats', 'Their temperatures make the Climate row on Today.', multi('climates', of('climate')))
      + block('Inside temperature', 'Shown in the top right of Today.', single('inside', S.s.climates.filter((id) => st(id))));
  }
  function doorsSection() {
    const garage = [...new Set([...garageLike(), ...doorSensors(), ...S.s.garage.map(([id]) => id).filter((id) => st(id))])];
    return block('Locks', 'Today warns when one is unlocked, and Lock all locks these.', multi('locks', of('lock'), { rename: true }))
      + block('Garage and other doors', 'Today warns when one is open.', multi('garage', garage, { rename: true }))
      + block('Power outage sensor (optional)', 'A sensor that turns on when the grid is down. Adds a Power row to Today.', single('grid', outageLike()))
      + block('Backup battery (optional)', 'Shown on the Power row as a percentage.', single('battery', batteries()));
  }
  function listsSection() {
    return block('Groceries', 'The list on the Today screen, sorted by aisle on Lists. Any Home Assistant to-do list works: Google Tasks, Todoist, Local To-do, or Reminders through the Home Assistant app.', single('groceries', of('todo')))
      + block('Lists tab', 'The lists you can open on the Lists tab.', multi('lists', of('todo')));
  }
  function featuresSection() {
    const rows = FEATURES.map(([k, name, text]) => `<div class="srow ${C.features[k] ? 'on' : ''}" data-act="s-feature" data-k="${k}"><span class="tog"></span><span class="sname"><b>${esc(name)}</b><span class="muted">${esc(text)}</span></span></div>${k === 'recipes' && C.features.recipes ? keyCard() : ''}${k === 'timers' && S.timerMsg ? `<div class="fmsg">${esc(S.timerMsg)}</div>` : ''}`).join('');
    return block('Tabs and extras', 'Anything switched off disappears from the screen. Switch it back on any time.', `<div class="spick one">${rows}</div>`);
  }
  // The Recipes key card (plan v3): what it's for, a Get a key link, paste, Test (one tiny call), saved on the server.
  function keyCard() {
    const r = S.recipes;
    if (r) return `<div class="keycard"><b>${esc(S.providers[r.provider] || r.provider)} key ending ${esc(r.last4)}</b><span class="muted">${r.from === 'config' ? 'From the app\'s Configuration tab.' : 'Saved on this Home Assistant. It never leaves it except to ask the AI.'}</span>
      <div class="btns">${r.from === 'card' ? '<button class="pill" data-act="s-key-remove">Remove key</button>' : ''}<button class="pill" data-act="s-key-new">Use a different key</button></div>${S.keyMsg ? `<div class="fmsg">${esc(S.keyMsg)}</div>` : ''}</div>`;
    const prov = Object.entries(S.providers).map(([k, n]) => `<button class="pill sm ${S.keyProvider === k ? 'dark' : ''}" data-act="s-key-prov" data-v="${k}">${esc(n)}</button>`).join('');
    return `<div class="keycard"><span class="muted">Recipes asks an AI to write each recipe. Pick a service, get a key from its website (it needs billing set up there, usually a few cents a recipe), and paste it here.</span>
      <div class="btns">${prov}</div>
      <a class="maplink" href="${KEY_LINKS[S.keyProvider] || '#'}" target="_blank" rel="noopener">Get a key ›</a>
      <div class="askrow"><input id="skey" type="password" placeholder="Paste the key" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="pill dark" data-act="s-key-save">${S.keyBusy ? 'Testing…' : 'Test and save'}</button></div>
      ${S.keyMsg ? `<div class="fmsg">${esc(S.keyMsg)}</div>` : ''}</div>`;
  }
  // 1.0.7: how the last few wakes went (see wake() in hub.js), so a slow one can be pinned down.
  function connectionSection() {
    const ms = (v) => (typeof v === 'number' ? `${v} ms` : '–');
    const rows = ha.wakes.map((w) => `<tr><td>${esc(new Date(w.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</td><td>${w.away != null ? `${w.away}s away` : '–'}</td><td>${esc(w.phase)}</td><td>${ms(w.checkMs)}</td><td>${ms(w.readyMs)}</td><td>${ms(w.statesMs)}</td><td>${ms(w.paintMs)}</td></tr>`).join('');
    const table = ha.wakes.length ? `<table class="wakes"><tr><th>When</th><th>Asleep</th><th>Result</th><th>Check</th><th>Connect</th><th>States</th><th>On screen</th></tr>${rows}</table>`
      : '<div class="muted">No wakes yet. Let the screen sleep for a minute, wake it, and come back here.</div>';
    return block('Wake timings', 'What happens each time this screen wakes up: <b>Check</b> asks Home Assistant if the connection is still alive, <b>Connect</b> opens a new one if it was not, <b>States</b> downloads what everything is doing now, and <b>On screen</b> is the total until the page was refreshed.', table)
      + block('Connection', '', `<div class="muted">${ha.connected ? 'Connected to Home Assistant.' : 'Not connected.'}</div>`)
      + (ha.debug?.queue ? block('Music queue (for debugging)', 'What Music Assistant sent back for the queue.', `<div class="muted" style="word-break:break-all;font-size:12px">${esc(ha.debug.queue)}</div>`) : '');
  }
  const SECTION = { connection: connectionSection, rooms: roomsSection, speakers: speakersSection, climate: climateSection, doors: doorsSection, lists: listsSection, features: featuresSection };

  function settingsScreen() {
    if (!S.s) return `${header('Settings')}<div class="later"><div class="card">Waiting for Home Assistant…</div></div>`;
    const nav = SECTIONS.map(([k, n]) => `<button class="chip ${S.view === k ? 'on' : ''}" data-act="s-view" data-v="${k}">${n}</button>`).join('');
    return `${header('Settings')}<div class="chips">${nav}<span class="sp"></span>${S.saving ? '<span class="muted fbusy">Saving…</span>' : ''}${S.msg ? `<span class="fmsg">${esc(S.msg)}</span>` : ''}<button class="chip" data-act="s-wizard">Run setup again</button></div>
      <div class="card sbody"><div class="scroll">${SECTION[S.view]()}</div></div>`;
  }

  // ---- first-run setup --------------------------------------------------------------------------------------------
  function wizardScreen() {
    if (!S.s) return `<div class="later"><div class="card">Waiting for Home Assistant…</div></div>`;
    const [k, name] = STEPS[S.step];
    const dots = STEPS.map(([, n], i) => `<i class="${i === S.step ? 'on' : i < S.step ? 'past' : ''}" title="${esc(n)}"></i>`).join('');
    let body;
    if (k === 'welcome') body = `<div class="card wiz"><h2>Welcome to Home Coordinator</h2><p>A few short steps set it up for your home: rooms, people, calendars, speakers and the rest. Home Coordinator has already looked at what Home Assistant has, so most steps are checking its guesses.</p><p>You can skip anything and change it later in Settings.</p></div>`;
    else if (k === 'people') body = ctx.famReady() ? `<p class="shint wizhint">Add everyone in the house. People get a checkbox on the calendar; labels (like School) group calendars that aren't one person's.</p>${haPeople()}${ctx.famProfiles()}` : '<div class="card">Loading…</div>';
    else if (k === 'calendars') body = ctx.famReady() ? `<p class="shint wizhint">Add each calendar with its private link (Google: Settings › the calendar › Integrate calendar › Secret address in iCal format), then tick whose it is.</p>${ctx.famCalendars()}` : '<div class="card">Loading…</div>';
    else if (k === 'done') body = `<div class="card wiz"><h2>All set</h2><p>Home Coordinator is ready. Everything you picked is under Settings (the gear on the left), and you can run this setup again from there.</p><p><b>Wall tablet:</b> on the tablet, open <code>http://homeassistant.local:8787</code> (or your Home Assistant's address with :8787). It asks for a code, which is on the Tablets page at the bottom right of this screen.</p></div>`;
    else body = `<div class="card sbody"><div class="scroll">${SECTION[k === 'doors' ? 'doors' : k]()}</div></div>`;
    return `<div class="head"><span class="clock sm">${esc(name)}</span><span class="date">Setup · step ${S.step + 1} of ${STEPS.length}</span></div>
      ${body}
      <div class="wizfoot"><button class="pill" data-act="s-back" ${S.step ? '' : 'disabled'}>‹ Back</button><div class="dots">${dots}</div>
      ${S.step < STEPS.length - 1 ? `<button class="pill" data-act="s-skip">Finish later</button><button class="pill dark" data-act="s-next">Next ›</button>` : '<button class="pill dark" data-act="s-finish">Start using Home Coordinator</button>'}</div>`;
  }

  // People Home Assistant already knows (person.*) who aren't profiles yet: one tap adds each.
  function haPeople() {
    const have = new Set((ctx.famData()?.profiles || []).map((p) => p.name.trim().toLowerCase()));
    const add = of('person').map(fname).filter((n) => !have.has(n.toLowerCase()));
    return add.length ? `<div class="btns wizpeople"><span class="wizhint">From Home Assistant:</span>${add.map((n) => `<button class="pill" data-act="s-person" data-name="${esc(n)}">＋ ${esc(n)}</button>`).join('')}</div>` : '';
  }

  // ---- the House tab without a map: a card per room --------------------------------------------------------------
  function roomStatus(a) {
    const ls = lightsIn(a), on = ls.filter((id) => st(id).state === 'on').length, t = tempIn(a);
    return { lit: on > 0, sub: [t !== null ? `${t}°` : '', on ? `${on} on` : ''].filter(Boolean).join(' · ') };
  }
  const lightsIn = (a) => Object.keys(ha.states).filter((id) => id.startsWith('light.') && areaId(id) === a && usable(id) && !isGroup(st(id))).sort((x, y) => fname(x).localeCompare(fname(y)));
  function tempIn(a) {
    const c = Object.keys(ha.states).find((id) => id.startsWith('climate.') && areaId(id) === a && typeof st(id).attributes.current_temperature === 'number');
    if (c) return Math.round(st(c).attributes.current_temperature);
    const s = Object.keys(ha.states).find((id) => id.startsWith('sensor.') && areaId(id) === a && dc(st(id)) === 'temperature' && !isNaN(Number(st(id).state)));
    return s ? Math.round(Number(st(s).state)) : null;
  }
  const shortName = (id, room) => fname(id).replace(new RegExp('^' + room.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '') || fname(id);
  function roomsScreen() {
    if (C.houseView === 'plan' && plan.hasPlan()) return plan.houseScreen(roomStatus, favoriteScenes().map((x) => `<button class="chip" data-act="scene" data-id="${x.eid}">${esc(x.name)}</button>`).join(''));
    const areas = (C.rooms.length ? C.rooms.map((a) => ha.areas.find((x) => x.area_id === a)).filter(Boolean) : ha.areas.slice().sort((a, b) => a.name.localeCompare(b.name)));
    const cards = areas.map((a) => {
      const ls = lightsIn(a.area_id), t = tempIn(a.area_id), lit = ls.filter((id) => st(id).state === 'on');
      return `<div class="card room ${lit.length ? 'lit' : ''}"><div class="rhead"><b>${esc(a.name)}</b><span class="muted">${t !== null ? `${t}°` : ''}</span></div>
        <div class="rlights">${ls.map((id) => `<button class="pill sm ${st(id).state === 'on' ? 'on' : ''}" data-act="s-light" data-id="${esc(id)}">${esc(shortName(id, a.name))}</button>`).join('') || '<span class="muted">No lights</span>'}</div>
        ${lit.length ? `<button class="rlink" data-act="s-room-off" data-a="${esc(a.area_id)}">All off</button>` : ''}</div>`;
    }).join('');
    const scenes = favoriteScenes().map((x) => `<button class="pill" data-act="scene" data-id="${x.eid}">${esc(x.name)}</button>`).join('');
    return `${header('House')}${scenes ? `<div class="btns">${scenes}</div>` : ''}<div class="scroll rooms">${cards || '<div class="card">Home Assistant has no areas yet. Add rooms under Settings › Areas, labels & zones, and put your lights in them.</div>'}</div>`;
  }
  // Scenes with HA's "Favorite" label (the same rule as the 3D map's main screen).
  function favoriteScenes() {
    if (C.houseView === 'map' && ctx.houseOs) { const card = customElements.get('house-os-card') ? ctx.houseOs() : null; return card?.favoriteScenes ? card.favoriteScenes(ha.hass) : []; }
    return of('scene', (s, id) => (ent(id).labels || []).some((l) => /^favou?rites?$/i.test(l))).map((eid) => ({ eid, name: fname(eid) }));
  }

  // ---- kitchen timers: create the helpers in HA (plan v3) ---------------------------------------------------------
  async function makeTimers() {
    const ids = [];
    for (const n of [1, 2, 3]) {
      const t = `timer.kitchen_timer_${n}`, label = `input_text.kitchen_timer_${n}_name`;
      if (!st(t)) await ha.callWS({ type: 'timer/create', name: `Kitchen timer ${n}`, icon: 'mdi:timer-outline', duration: '00:10:00', restore: true });
      if (!st(label)) await ha.callWS({ type: 'input_text/create', name: `Kitchen timer ${n} name`, max: 40 });
      ids.push(t);
    }
    return ids;
  }

  // ---- taps -------------------------------------------------------------------------------------------------------
  async function tap(d) {
    const s = S.s;
    switch (d.act) {
      case 's-view': S.view = d.v; render(); return true;
      case 's-multi': {
        const k = d.k, id = d.id;
        if (k === 'rooms') { const all = ha.areas.map((a) => a.area_id); const cur = s.rooms.length ? s.rooms : all; s.rooms = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; if (all.every((a) => s.rooms.includes(a))) s.rooms = []; }
        else if (k === 'lists') { const all = of('todo'); const cur = s.lists === null ? all : s.lists; s.lists = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; if (all.every((x) => s.lists.includes(x))) s.lists = null; }
        else if (NAMED.includes(k)) {
          s[k] = s[k].some((p) => p[0] === id) ? s[k].filter((p) => p[0] !== id) : [...s[k], [id, k === 'speakers' ? playerName(id) : fname(id)]];
          if (k === 'speakers' && !s.speakers.some((p) => p[0] === s.mainSpeaker)) s.mainSpeaker = s.speakers[0]?.[0] || null;
        } else {
          s[k] = s[k].includes(id) ? s[k].filter((x) => x !== id) : [...s[k], id];
          if (k === 'climates' && !s.climates.includes(s.inside)) s.inside = s.climates[0] || null;
        }
        changed(); return true;
      }
      case 's-one': s[d.k] = s[d.k] === d.id && d.opt === '1' ? null : d.id; changed(); return true;
      case 's-rename': ctx.setSheet({ kind: 's-rename', k: d.k, id: d.id, name: nameIn(d.k, d.id) || fname(d.id) }); render(); setTimeout(() => document.getElementById('sname')?.focus(), 50); return true;
      case 's-rename-save': {
        const sh = ctx.getSheet(), v = document.getElementById('sname')?.value.trim();
        ctx.setSheet(null);
        if (v) { const p = s[sh.k].find((x) => x[0] === sh.id); if (p) p[1] = v; changed(); } else render();
        return true;
      }
      case 's-other': S.showOther = !S.showOther; render(); return true;
      case 's-house': s.houseView = d.v; changed(); return true;
      case 's-cardsdir': { s.cardsDir = document.getElementById('scardsdir')?.value.trim() || ''; S.edits = (S.edits || 0) + 1; await save(); location.reload(); return true; }
      case 's-cardsdefault': { s.cardsDir = ''; S.edits = (S.edits || 0) + 1; await save(); location.reload(); return true; }
      case 's-cardsreload': location.reload(); return true;
      case 's-muser': s.musicUser = document.getElementById('smuser')?.value.trim() || ''; changed(); return true;
      case 's-person': await ctx.addPerson(d.name); render(); return true;
      case 's-feature': {
        const k = d.k, on = !s.features[k];
        if (k === 'timers' && on) {
          S.timerMsg = 'Creating the timer helpers in Home Assistant…'; render();
          try { s.timers = await makeTimers(); S.timerMsg = ''; }
          catch (e) { S.timerMsg = `Home Assistant didn't create the timers: ${e?.message || e}`; render(); return true; }
        }
        s.features = { ...s.features, [k]: on }; changed(); return true;
      }
      case 's-key-prov': S.keyProvider = d.v; S.keyMsg = ''; render(); return true;
      case 's-key-new': S.recipes = null; S.keyMsg = ''; render(); return true;
      case 's-key-save': {
        const key = document.getElementById('skey')?.value.trim();
        if (!key || S.keyBusy) return true;
        S.keyBusy = true; S.keyMsg = ''; render();
        const r = await ctx.postJson('settings/recipes-key', { provider: S.keyProvider, key }).catch(() => ({ ok: false, error: "Couldn't reach the Home Coordinator server." }));
        S.keyBusy = false;
        if (r.ok) { S.recipes = r.recipes; S.keyMsg = 'Saved. Recipes is ready.'; ctx.recipesChanged?.(); } else S.keyMsg = r.error || "That key didn't work.";
        render(); return true;
      }
      case 's-key-remove': { const r = await ctx.postJson('settings/recipes-key-remove', {}).catch(() => ({})); S.recipes = r.recipes || null; S.keyMsg = r.recipes ? 'Removed. The key from the app\'s Configuration tab is in use.' : 'Removed.'; ctx.recipesChanged?.(); render(); return true; }
      case 's-wizard': S.step = 0; ctx.setTab('setup'); render(); return true;
      case 's-next': if (S.step === 1 || S.step === 2) ctx.loadFamily(); S.step = Math.min(STEPS.length - 1, S.step + 1); if (['people', 'calendars'].includes(STEPS[S.step][0])) ctx.loadFamily(); save(); render(); return true;
      case 's-back': S.step = Math.max(0, S.step - 1); render(); return true;
      case 's-skip': ctx.setTab('today'); save(); render(); return true;
      case 's-finish': await save({ setupDone: true }); ctx.setTab('today'); render(); return true;
      case 's-light': await ha.callService('light', 'toggle', { entity_id: d.id }).catch(() => {}); if (ctx.getSheet()) setTimeout(render, 300); return true;
      case 'p-dev-svc': await plan.devService(d); return true;
      case 'p-room': ctx.setSheet({ kind: 's-room', a: d.a }); render(); return true;
      case 'p-start': await plan.tap(d); return true;   // plan edits set houseView 'plan' (see planModule's changed)
      case 's-room-off': { const ids = Object.keys(ha.states).filter((id) => id.startsWith('light.') && areaId(id) === d.a && st(id).state === 'on'); if (ids.length) await ha.callService('light', 'turn_off', { entity_id: ids }).catch(() => {}); if (ctx.getSheet()) setTimeout(render, 300); return true; }
    }
    if (d.act.startsWith('p-')) return plan.tap(d).then((x) => x || plan.houseTap(d));
    return false;
  }
  function sheetHtml(sh) {
    if (sh.kind === 's-room') {
      const name = areaName(sh.a), ls = lightsIn(sh.a), t = tempIn(sh.a), lit = ls.some((id) => st(id).state === 'on');
      return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${esc(name)}${t !== null ? ` · ${t}°` : ''}</h3>
        <div class="btns rlights">${ls.map((id) => `<button class="pill ${st(id).state === 'on' ? 'on' : ''}" data-act="s-light" data-id="${esc(id)}">${esc(shortName(id, name))}</button>`).join('') || '<span class="muted">No lights in this room in Home Assistant.</span>'}</div>
        <div class="btns">${lit ? `<button class="pill" data-act="s-room-off" data-a="${esc(sh.a)}">All off</button>` : ''}<button class="pill" data-act="sheet-x">Close</button></div></div></div>`;
    }
    if (sh.kind === 's-dev') return plan.devSheet(sh.id);
    if (sh.kind === 's-floor') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>Rename floor</h3>
      <input id="pfname" value="${esc(sh.name)}" autocomplete="off"><div class="btns"><button class="pill dark" data-act="p-rename-floor-save">Save</button><button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
    if (sh.kind === 's-rename') return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>Rename</h3>
      <input id="sname" value="${esc(sh.name)}" autocomplete="off"><div class="muted">${esc(sh.id)}</div><div class="btns"><button class="pill dark" data-act="s-rename-save">Save</button><button class="pill" data-act="sheet-x">Cancel</button></div></div></div>`;
    return '';
  }

  return { S, cardsLoaded, plan, dragging: () => plan.P.dragging, load, ensure, settingsScreen, wizardScreen, roomsScreen, favoriteScenes, tap, sheetHtml, keyCard, needsSetup: () => S.loaded && !S.setupDone };
}
