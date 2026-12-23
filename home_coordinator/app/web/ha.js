// The connection to Home Assistant, through the hub server's /ha socket (the server signs in to HA).
// Keeps every entity's state, and builds a `hass`-shaped object so the optional 3D map card works here unchanged.
// ?dev: no HA at all; states come from dev/snapshot.json and service calls only change the local copy.
export class HA extends EventTarget {
  constructor() {
    super();
    this.states = {}; this.entities = {}; this.devices = {}; this.areas = []; this.connected = false;
    this._id = 1; this._pending = new Map(); this._ws = null;
    this.timing = null; this.wakes = [];   // 1.0.7: how the last wakes went, for Settings (see wake())
    this.dev = new URLSearchParams(location.search).has('dev');
  }

  start() { return this.dev ? this._startDev() : this._connect(); }

  // 1.0.6: the same object until something changes, so a card can tell "nothing new" by identity (a fresh object every
  // call made the 3D map rebuild itself every second).
  get hass() {
    if (!this._hass) this._hass = { states: this.states, entities: this.entities, devices: this.devices, connected: this.connected,
      callService: (d, s, data) => this.callService(d, s, data), callWS: (m) => this.callWS(m) };
    return this._hass;
  }

  _changed() { this._hass = null; this.dispatchEvent(new Event('change')); }

  // Busy houses send many state changes a second (power sensors). Tell the page once per short burst, not once each.
  _changedSoon() {
    if (this._soon) return;
    this._soon = setTimeout(() => { this._soon = null; this._changed(); }, 60);
  }

  // 1.0.7: after the iPad sleeps its connection is usually dead, but the page keeps believing it is open and shows old
  // data until the browser times out. wake() asks Home Assistant a tiny question (ping); no answer in about 2 seconds
  // means reconnect now, with no 3 second wait.
  async wake() {
    if (this.dev) return;
    const t0 = performance.now();
    this.timing = { at: Date.now(), t0, phase: 'checking' };
    this.wakes.unshift(this.timing); this.wakes.length = Math.min(this.wakes.length, 8);
    const ok = this._ws && this._ws.readyState === 1 && this.connected && await this._ping(2000);
    this.timing.checkMs = Math.round(performance.now() - t0);
    if (ok) { this.timing.phase = 'still connected'; this.dispatchEvent(new Event('timing')); return; }
    this.timing.phase = 'reconnecting'; this._t0 = t0;
    this._drop(); this._connect();
  }

  // The heartbeat while the screen is on: a dead connection is noticed within about 25 seconds, not minutes.
  async heartbeat() {
    if (this.dev || !this._ws || this._ws.readyState !== 1 || !this.connected) return;
    if (!(await this._ping(5000))) { this._drop(); this._connect(); }
  }

  _ping(ms) {
    return new Promise((resolve) => {
      const ws = this._ws, id = this._id++;
      const done = (v) => { clearTimeout(timer); this._pending.delete(id); resolve(v); };
      const timer = setTimeout(() => done(false), ms);
      this._pending.set(id, { resolve: () => done(true), reject: () => done(false) });
      try { ws.send(JSON.stringify({ type: 'ping', id })); } catch { done(false); }
    });
  }

  // Let go of the current socket without waiting for it to say so (a dead one never does).
  _drop() {
    clearTimeout(this._retry);
    const ws = this._ws; this._ws = null;
    if (ws) { ws.onmessage = ws.onclose = null; try { ws.close(); } catch {} }
    this.connected = false;
    for (const p of this._pending.values()) p.reject({ message: 'disconnected' });
    this._pending.clear();
  }

  _connect() {
    clearTimeout(this._retry);
    const ws = new WebSocket(new URL('ha', location.href).href.replace(/^http/, 'ws'));
    this._ws = ws;
    const tStart = this._t0 ?? performance.now(); this._t0 = null;   // wake() sets _t0: the time is counted from the wake
    const timing = this.timing && this.timing.phase === 'reconnecting' ? this.timing : null;
    ws.onmessage = async (ev) => {
      if (ws !== this._ws) return;
      const msg = JSON.parse(ev.data);
      if (msg.type === 'ready') {
        const tReady = performance.now();
        this.connected = true; this.everConnected = true;
        if (timing) timing.readyMs = Math.round(tReady - tStart);
        // Only the states are needed to show something; the entity, device and area lists almost never change, so they
        // are read once and again only if they are old (1.0.7: a reconnect used to download all four every time).
        const needRegs = !this._regsAt || Date.now() - this._regsAt > 30 * 60 * 1000;
        const regs = needRegs ? Promise.all([this.callWS({ type: 'config/entity_registry/list' }), this.callWS({ type: 'config/device_registry/list' }),
          this.callWS({ type: 'config/area_registry/list' }).catch(() => [])]) : null;
        const states = await this.callWS({ type: 'get_states' });
        this.states = Object.fromEntries(states.map((s) => [s.entity_id, s]));
        if (timing) { timing.statesMs = Math.round(performance.now() - tReady); timing.sinceMs = Math.round(performance.now() - tStart); }
        if (!regs) this._changed();   // states are enough to show something
        if (regs) {
          const [ents, devs, areas] = await regs;
          // platform (sonos, music_assistant…), hidden and entity_category help Settings guess what a house has (0.10.0).
          this.entities = Object.fromEntries(ents.map((e) => [e.entity_id, { entity_id: e.entity_id, device_id: e.device_id, area_id: e.area_id, labels: e.labels || [],
            platform: e.platform, hidden: !!e.hidden_by, category: e.entity_category || null }]));
          this.devices = Object.fromEntries(devs.map((d) => [d.id, { id: d.id, area_id: d.area_id }]));
          this.areas = (areas || []).map((a) => ({ area_id: a.area_id, name: a.name, floor_id: a.floor_id || null }));
          this._regsAt = Date.now();
        }
        if (ws !== this._ws) return;
        this.callWS({ type: 'subscribe_events', event_type: 'state_changed' }, (e) => {
          const { entity_id, new_state } = e.data;
          // Changed in place: copying every entity on every event was slow on a Pi. (_changed makes a new hass object.)
          if (new_state) this.states[entity_id] = new_state; else delete this.states[entity_id];
          this._changedSoon();
        });
        this._changed();
        if (timing) timing.phase = 'reconnected';
        this.dispatchEvent(new Event('reconnected'));
        return;
      }
      const p = this._pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'event') return p.onEvent && p.onEvent(msg.event);
      if (!p.onEvent) this._pending.delete(msg.id);
      msg.success === false ? p.reject(msg.error) : p.resolve(msg.result);
    };
    ws.onclose = () => {
      if (ws !== this._ws) return;
      this._ws = null; this.connected = false; this._changed();
      for (const p of this._pending.values()) p.reject({ message: 'disconnected' });
      this._pending.clear();
      this._retry = setTimeout(() => this._connect(), 3000);   // the hub server or HA restarted: keep trying
    };
  }

  callWS(msg, onEvent) {
    if (this.dev) return this._devWS(msg);
    return new Promise((resolve, reject) => {
      if (!this._ws || this._ws.readyState !== 1) return reject({ message: 'not connected' });
      const id = this._id++;
      this._pending.set(id, { resolve, reject, onEvent });
      this._ws.send(JSON.stringify({ ...msg, id }));
    });
  }

  callService(domain, service, data = {}) {
    if (this.dev) return this._devService(domain, service, data);
    const { entity_id, ...rest } = data;
    return this.callWS({ type: 'call_service', domain, service, service_data: rest, target: entity_id ? { entity_id } : undefined });
  }

  // ---- offline preview -------------------------------------------------------------------------------------
  async _startDev() {
    const snap = await (await fetch('dev/snapshot.json', { cache: 'no-store' })).json();
    this.states = snap.states; this.entities = snap.entities || {}; this.devices = snap.devices || {}; this.areas = snap.areas || [];
    this.connected = true;
    // Sample lists (the real ones are HA to-do lists).
    const lists = { 'todo.shopping_list': ['Shopping list', ['Peanut butter', 'Lemons', 'Milk', 'Baby spinach', 'Eggs', 'Parmesan', 'Kitten food', 'Paper towels', 'Frozen peas'], ['Bread']],
      'todo.costco': ['Costco', ['Coffee beans', 'Olive oil', 'Dish soap', 'Batteries'], []],
      'todo.hardware_store': ['Hardware store', ['Furnace filter', 'Picture hooks'], []],
      'todo.family_to_do': ['Family to-do', ['Book dentist', 'Return library books', 'Change smoke alarm battery'], ['Order birthday gift']] };
    this._todo = {};
    for (const [eid, [name, open, done]] of Object.entries(lists)) {
      this._todo[eid] = [...open.map((x) => ({ summary: x, status: 'needs_action' })), ...done.map((x) => ({ summary: x, status: 'completed' }))].map((it, i) => ({ ...it, uid: `${eid}-${i}` }));
      this.states[eid] = { entity_id: eid, state: String(open.length), attributes: { friendly_name: name } };
    }
    const now = Date.now();
    const mk = (id, name, secs, total) => {
      this.states[id.replace('timer.', 'input_text.') + '_name'] = { entity_id: id.replace('timer.', 'input_text.') + '_name', state: secs ? name : '', attributes: {} };
      return { entity_id: id, state: secs ? 'active' : 'idle', last_changed: new Date().toISOString(),
        attributes: { friendly_name: id, duration: total, finishes_at: secs ? new Date(now + secs * 1000).toISOString() : undefined } };
    };
    const q = new URLSearchParams(location.search);
    if (q.has('demo')) {
      this.states['timer.kitchen_timer_1'] = mk('timer.kitchen_timer_1', 'Pasta', 432, '0:09:00');
      this.states['timer.kitchen_timer_2'] = mk('timer.kitchen_timer_2', 'Oven preheat', 160, '0:05:00');
      this.states['timer.kitchen_timer_3'] = mk('timer.kitchen_timer_3', '', 0, '0:10:00');
      const k = this.states['media_player.kitchen'];
      const kb = this.states['media_player.kates_bedroom']; if (kb) this.states['media_player.kates_bedroom'] = { ...kb, attributes: { ...kb.attributes, group_members: ['media_player.kates_bedroom'] } };
      if (k) this.states['media_player.kitchen'] = { ...k, state: 'playing', attributes: { ...k.attributes, group_members: ['media_player.kitchen'], media_position: 94, media_duration: 241, media_position_updated_at: new Date().toISOString(), media_title: 'All I Want for Christmas Is You', media_artist: 'Mariah Carey', media_playlist: 'Holiday Hits', app_name: 'Spotify', volume_level: 0.3, entity_picture: undefined } };
      const l = this.states['lock.back_door']; if (l) this.states['lock.back_door'] = { ...l, state: 'unlocked' };
      const f = this.states['lock.front_door']; if (f) this.states['lock.front_door'] = { ...f, state: 'locked' };
    }
    const phase = q.get('time');   // force the sky for screenshots: day | dawn | dusk | night
    if (phase) {
      const elev = { day: 30, dawn: 2, dusk: 2, night: -20 }[phase];
      this.states['sun.sun'] = { entity_id: 'sun.sun', state: elev > 0 ? 'above_horizon' : 'below_horizon', attributes: { elevation: elev, rising: phase === 'dawn' } };
    }
    this._changed();
  }

  async _devWS(msg) {
    if (msg.type === 'todo/item/list') return { items: (this._todo[msg.entity_id] || []).slice() };
    if (msg.type === 'media_player/browse_media') return { title: 'Favorites', children: [['Holiday Hits', 'Spotify'], ["Kids' Dance Party", 'Spotify'], ['Dinner Jazz', 'Apple Music'], ["'80s on 8", 'SiriusXM'], ['Holly', 'SiriusXM'], ['NPR News', 'TuneIn']]
      .map(([title, app], i) => ({ title, media_content_id: `FV:2/${i}`, media_content_type: 'favorite_item_id', can_play: true, thumbnail: null, app })) };
    return null;
  }

  async _devService(domain, service, data) {
    console.log('callService', domain, service, JSON.stringify(data));
    const set = (eid, state, attrs = {}) => { const s = this.states[eid]; if (s) this.states = { ...this.states, [eid]: { ...s, state, attributes: { ...s.attributes, ...attrs } } }; };
    // The two kitchen timer scripts, done here the way HA would.
    const nameOf = (t) => t.replace('timer.', 'input_text.') + '_name';
    if (domain === 'script' && data.entity_id === 'script.kitchen_timer_start') {
      const free = ['timer.kitchen_timer_1', 'timer.kitchen_timer_2', 'timer.kitchen_timer_3'].find((t) => this.states[t]?.state === 'idle');
      if (free) { this.states[nameOf(free)] = { entity_id: nameOf(free), state: data.variables.label || 'Kitchen timer', attributes: {} }; set(free, 'active', { duration: fromSecs(data.variables.minutes * 60), finishes_at: new Date(Date.now() + data.variables.minutes * 60000).toISOString() }); }
    }
    if (domain === 'script' && data.entity_id === 'script.kitchen_timer_cancel') {
      const t = data.variables.entity_id; set(t, 'idle', { finishes_at: undefined }); this.states[nameOf(t)] = { entity_id: nameOf(t), state: '', attributes: {} };
    }
    for (const eid of [].concat(data.entity_id || [])) {
      const s = this.states[eid]; if (!s) continue;
      if (domain === 'light') set(eid, service === 'toggle' ? (s.state === 'on' ? 'off' : 'on') : service === 'turn_on' ? 'on' : 'off');
      if (domain === 'lock') set(eid, service === 'lock' ? 'locked' : 'unlocked');
      if (domain === 'media_player' && service === 'media_play_pause') set(eid, s.state === 'playing' ? 'paused' : 'playing');
      if (domain === 'media_player' && service === 'volume_set') set(eid, s.state, { volume_level: data.volume_level });
      if (domain === 'media_player' && service === 'play_media') set(eid, 'playing', { media_title: ['Holiday Hits', "Kids' Dance Party", 'Dinner Jazz', "'80s on 8", 'Holly', 'NPR News'][Number(String(data.media_content_id).split('/')[1])] || 'Favorite', media_artist: '', app_name: 'Sonos' });
      if (domain === 'media_player' && service === 'join') for (const m of data.group_members) { const g = [eid, ...data.group_members]; set(eid, s.state, { group_members: g }); set(m, s.state, { group_members: g, media_title: s.attributes.media_title }); }
      if (domain === 'media_player' && service === 'unjoin') { for (const o of s.attributes.group_members || []) { const os = this.states[o]; if (os && o !== eid) set(o, os.state, { group_members: (os.attributes.group_members || []).filter((x) => x !== eid) }); } set(eid, 'idle', { group_members: [eid] }); }
      if (domain === 'timer' && service === 'start') { const secs = toSecs(data.duration || (s.state === 'paused' ? s.attributes.remaining : s.attributes.duration)); set(eid, 'active', { duration: data.duration ? fromSecs(secs) : s.attributes.duration, finishes_at: new Date(Date.now() + secs * 1000).toISOString() }); }
      if (domain === 'timer' && service === 'cancel') set(eid, 'idle', { finishes_at: undefined });
      if (domain === 'timer' && service === 'pause' && s.state === 'active') set(eid, 'paused', { remaining: fromSecs((Date.parse(s.attributes.finishes_at) - Date.now()) / 1000), finishes_at: undefined });
      if (domain === 'timer' && service === 'change') set(eid, s.state, { finishes_at: new Date(Date.parse(s.attributes.finishes_at) + toSecs(data.duration) * 1000).toISOString() });
      if (domain === 'todo' && service === 'add_item') this._todo[eid].unshift({ uid: String(Math.random()), summary: data.item, status: 'needs_action' });
      if (domain === 'todo' && service === 'update_item') { const it = this._todo[eid].find((i) => i.summary === data.item || i.uid === data.item); if (it) it.status = data.status; }
      if (domain === 'todo' && service === 'remove_completed_items') this._todo[eid] = this._todo[eid].filter((i) => i.status !== 'completed');
      if (domain === 'todo') set(eid, String(this._todo[eid].filter((i) => i.status === 'needs_action').length));
    }
    this._changed();
  }
}

export function toSecs(d) {
  if (typeof d === 'number') return d;
  const p = String(d || '0').split(':').map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : p[0];
}
export function fromSecs(t) { t = Math.round(t); return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
