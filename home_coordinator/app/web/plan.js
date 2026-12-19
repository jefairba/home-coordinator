// Floor plan (0.11.0): draw the house as rectangles on a grid, one floor at a time, each rectangle a Home Assistant
// area. The House tab then shows the plan: a room glows when its lights are on and shows its temperature, and a tap
// opens its lights. Saved in settings.floorPlan = { floors: [{ id, name, rooms: [{ area, x, y, w, h }] }] }, in grid
// squares (call them feet). Houses with no plan keep the room cards; the built-in 3D map stays for its own house.
//
// Editing: pick a room chip, then drag on the grid to draw it. Tap a drawn room to select it; drag it to move it,
// drag its corner dot to resize it. The page doesn't redraw while a finger is down (plan.dragging), so a drag is
// drawn straight on the SVG and saved when the finger lifts.
//
// Loading from a file (0.11.6): "Load from a file" takes either
// - a picture of the floor (a photo, a scan, a real-estate listing's plan, PNG/JPEG/SVG/WebP): it's shrunk in the
//   browser, saved on the server (/settings/floor-image) and drawn under the grid, so the rooms can be traced over
//   it. It can also show under the rooms on the House tab. A plan with a picture and no rooms still shows on House.
// - a floor plan file (.json) that "Save to a file" wrote, or one written by hand or by Claude:
//   { floors: [{ name, rooms: [{ area: 'kitchen' or name: 'Kitchen', x, y, w, h }] }] } on the 48 x 30 grid.
//   Rooms are matched to Home Assistant areas by id or name; ones that match nothing are skipped and counted.
//
// Devices (0.11.10): "Place devices" mode puts a floor's Home Assistant devices on the plan as small icons, saved as
// floor.devices = [{ id: entity_id, x, y }] (grid units, tenths). Pick a room, tap one of its devices, tap a spot;
// drag a placed icon to move it. On the House tab lights, switches and fans toggle with a tap; the rest open a card.
export const GW = 48, GH = 30;

// Which entities can go on the plan, and the icon each gets (stroke drawings on a 24 x 24 box).
const DOOR = ['door', 'window', 'garage_door', 'opening', 'garage', 'gate'];
export function devKind(id, st) {
  const d = id.split('.')[0], dc = st?.attributes?.device_class;
  if (['light', 'switch', 'fan', 'media_player', 'climate', 'lock'].includes(d)) return d;
  if (d === 'cover') return 'door';
  if (d === 'binary_sensor' && DOOR.includes(dc)) return 'door';
  if (d === 'binary_sensor' && ['motion', 'occupancy', 'presence'].includes(dc)) return 'motion';
  if (d === 'sensor' && dc === 'temperature') return 'temp';
  return null;
}
const ICON = {
  light: '<circle cx="12" cy="10" r="5"/><path d="M10 18h4M10.5 21h3"/>',
  switch: '<rect x="8" y="3" width="8" height="18" rx="4"/><circle cx="12" cy="8.5" r="2"/>',
  fan: '<circle cx="12" cy="12" r="2"/><path d="M12 10V4M13.7 13l5.2 3M10.3 13l-5.2 3"/>',
  media_player: '<rect x="7" y="3" width="10" height="18" rx="2"/><circle cx="12" cy="14" r="3"/><circle cx="12" cy="7" r=".6"/>',
  climate: '<circle cx="12" cy="12" r="8"/><path d="M12 12l3.5-3.5"/>',
  lock: '<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/>',
  door: '<path d="M7 21V3h10v18M5 21h14"/><circle cx="14.5" cy="12" r=".7"/>',
  motion: '<circle cx="12" cy="5" r="1.6"/><path d="M12 8l-1 6 3 3v4M11 14l-3 7M11 10l-3 2M12 10l3 1"/>',
  temp: '<path d="M10 4v10a4 4 0 1 0 4 0V4a2 2 0 0 0-4 0z"/>',
};   // grid squares across and down

export function planModule(ctx) {
  const { ha, esc, render } = ctx;
  const P = { floor: 0, pick: null, sel: null, dragging: false, drag: null, msg: '', busy: false, mode: 'rooms', dpick: null, dsel: null };
  const st = (id) => ha.states[id];
  const fname = (id) => String(st(id)?.attributes?.friendly_name || id).trim();
  // A device's look right now: on (glows), warn (unlocked/open), and a short value (temperatures).
  function devLook(id) {
    const s = st(id), k = devKind(id, s);
    if (!s) return { k: k || 'light', cls: 'gone', val: '' };
    const on = ['on', 'playing', 'heat', 'cool', 'heat_cool', 'open', 'opening'].includes(s.state) && !['lock', 'door', 'motion'].includes(k) || (k === 'motion' && s.state === 'on');
    const warn = (k === 'lock' && s.state === 'unlocked') || (k === 'door' && ['on', 'open', 'opening'].includes(s.state));
    const t = k === 'climate' ? s.attributes.current_temperature : k === 'temp' ? Number(s.state) : null;
    return { k, cls: warn ? 'warn' : on ? 'on' : '', val: typeof t === 'number' && !isNaN(t) ? `${Math.round(t)}°` : '' };
  }
  // The devices of an area that can go on the plan (an entity's own area, else its device's).
  function devicesIn(area) {
    return Object.keys(ha.states).filter((id) => devKind(id, st(id)) && ctx.areaOf(id) === area && ctx.usable(id) && !Array.isArray(st(id).attributes.entity_id))
      .sort((a, b) => fname(a).localeCompare(fname(b)));
  }
  const placedDevs = () => new Set(floors().flatMap((f) => (f.devices || []).map((d) => d.id)));
  function devSvg(floor, editing) {
    return (floor?.devices || []).map((d) => {
      const L = devLook(d.id), sel = editing && P.dsel === d.id;
      return `<g class="pdev ${L.cls} ${sel ? 'sel' : ''}" data-dev="${esc(d.id)}" ${editing ? '' : `data-act="p-dev" data-id="${esc(d.id)}"`} transform="translate(${d.x} ${d.y})">
        <circle r="1.15"/><g transform="scale(.08) translate(-12 -12)">${ICON[L.k] || ICON.light}</g>
        ${L.val ? `<text y="2.3" font-size="1">${esc(L.val)}</text>` : ''}<title>${esc(fname(d.id))}</title></g>`;
    }).join('');
  }
  const plan = () => ctx.settings().floorPlan;
  const floors = () => plan()?.floors || [];
  const areaName = (a) => ha.areas.find((x) => x.area_id === a)?.name || a;

  // ---- drawing (shared by the editor and the House tab) ----------------------------------------------------------
  // A floor's picture is fitted into the grid from its top-left corner, keeping its shape.
  function imgBox(floor) {
    const im = floor?.image;
    if (!im) return null;
    const w = Math.min(GW, GH * im.ar);
    return { x: 0, y: 0, w, h: w / im.ar, href: `settings/floor-image/${encodeURIComponent(floor.id)}?v=${im.v}` };
  }
  // Text width in grid units, measured with the page's own font.
  let mctx = null;
  function measure(t, fs) {
    if (!mctx) { mctx = document.createElement('canvas').getContext('2d'); mctx.font = `650 100px ${getComputedStyle(document.body).fontFamily}`; }
    return mctx.measureText(t).width / 100 * fs;
  }
  function fitLabel(name, r, fs0) {
    const room = r.w - 0.9, tall = r.h - 0.9;
    const lineH = (f, n) => f * 1.1 * n;
    const split = (f) => {   // best two-line split that fits, or null
      const words = name.split(/\s+/);
      let best = null;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        const w = Math.max(measure(a, f), measure(b, f));
        if (w <= room && (!best || w < best.w)) best = { w, lines: [a, b] };
      }
      return best && lineH(f, 2) <= tall ? best.lines : null;
    };
    for (const f of [fs0, fs0 * 0.85, fs0 * 0.72]) {
      if (measure(name, f) <= room && f <= tall) return { fs: f, lines: [name] };
      const two = split(f);
      if (two) return { fs: f, lines: two };
    }
    if (r.h > r.w * 1.4) for (const f of [fs0, fs0 * 0.85, fs0 * 0.72]) if (measure(name, f) <= tall && f <= room) return { fs: f, lines: [name], side: true };
    const f = fs0 * 0.72;
    let t = name;
    while (t.length > 1 && measure(t + '…', f) > room) t = t.slice(0, -1);
    return { fs: f, lines: [t.trimEnd() + '…'] };
  }
  function svg(floor, { editing, status } = {}) {
    const ib = imgBox(floor), showImg = ib && (editing || floor.image.show);
    const rs = [...(floor?.rooms || []), ...(showImg ? [ib] : [])];
    let vb = [-0.5, -0.5, GW + 1, GH + 1];
    if (!editing && rs.length) {
      const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
      const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
      vb = [x0 - 0.5, y0 - 0.5, x1 - x0 + 1, y1 - y0 + 1];
    }
    // Labels (0.11.11): one size for every room on the floor (set by how much of the house is on screen), in the
    // room's top-left corner, made to fit: two lines, then a bit smaller, then sideways in a tall narrow room, then cut.
    const fs = Math.max(0.55, Math.min(1.25, Math.max(vb[2], vb[3] * 1.6) * 0.02));
    const labels = [];   // drawn above the device icons, with a halo, so an icon near a name never hides it
    const rooms = (floor?.rooms || []).map((r) => {
      const s = status ? status(r.area) : {};
      const sel = editing && P.sel === r.area;
      const L = fitLabel(areaName(r.area), r, fs);
      const tx = L.side ? r.x + 0.45 + L.fs : r.x + 0.45, ty = r.y + 0.45 + L.fs * 0.85;
      const lines = L.lines.map((t, i) => `<tspan x="${L.side ? r.x + 0.45 + L.fs * 0.85 + i * L.fs * 1.1 : tx}" ${L.side ? '' : `dy="${i ? L.fs * 1.1 : 0}"`}>${esc(t)}</tspan>`).join('');
      const label = L.side
        ? `<text class="pname" transform="rotate(-90 ${r.x + 0.45} ${r.y + r.h - 0.45})" x="${r.x + 0.45}" y="${r.y + r.h - 0.45 + L.fs * 0.85}" font-size="${L.fs}">${esc(L.lines.join(' '))}</text>`
        : `<text class="pname" x="${tx}" y="${ty}" font-size="${L.fs}">${lines}</text>`;
      const subFs = L.fs * 0.78, subY = ty + L.fs * 1.1 * (L.lines.length - 1) + L.fs * 1.15;
      const sub = s.sub && !L.side && subY + 0.3 < r.y + r.h && measure(s.sub, subFs) < r.w - 0.9 ? `<text class="psub" x="${tx}" y="${subY}" font-size="${subFs}">${esc(s.sub)}</text>` : '';
      labels.push(`<g class="plabel ${s.lit ? 'lit' : ''}" style="--halo:${(L.fs * 0.28).toFixed(2)}">${label}${sub}</g>`);
      const k = editing ? 0 : 0.12;   // a hairline gap between rooms on the House tab, so shared walls don't double up
      return `<g class="proom ${s.lit ? 'lit' : ''} ${sel ? 'sel' : ''}" data-area="${esc(r.area)}" ${editing ? '' : `data-act="p-room" data-a="${esc(r.area)}"`}>
        <rect x="${r.x + k}" y="${r.y + k}" width="${r.w - 2 * k}" height="${r.h - 2 * k}" rx="0.35"/>
        ${sel ? `<circle class="phandle" cx="${r.x + r.w}" cy="${r.y + r.h}" r="0.9" data-handle="1"/>` : ''}
      </g>`;
    }).join('');
    const grid = editing ? `<pattern id="pgrid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" class="pgl"/></pattern>
      <pattern id="pgrid5" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="url(#pgrid)"/><path d="M5 0H0V5" fill="none" class="pgl5"/></pattern>` : '';
    const pic = showImg ? `<image class="pimg" href="${esc(ib.href)}" x="${ib.x}" y="${ib.y}" width="${ib.w}" height="${ib.h}" preserveAspectRatio="xMidYMid meet"/>` : '';
    return `<svg class="plan ${editing ? 'edit' : ''} ${showImg ? 'onimg' : ''}" viewBox="${vb.join(' ')}" preserveAspectRatio="xMidYMid meet">
      <defs>${grid}</defs>${editing ? `<rect class="pbg" x="0" y="0" width="${GW}" height="${GH}" fill="var(--panel)"/>` : ''}${pic}${editing ? `<rect class="pbg" x="0" y="0" width="${GW}" height="${GH}" fill="url(#pgrid5)"/>` : ''}${rooms}${devSvg(floor, editing)}${labels.join('')}</svg>`;
  }

  // ---- the editor (Settings > Rooms > Floor plan) -----------------------------------------------------------------
  function editor() {
    const fl = floors();
    const msg = P.msg ? `<div class="pmsg">${esc(P.msg)}</div>` : '';
    if (!fl.length) return `<div class="sblock"><h4>Your floor plan</h4><p class="shint">Draw your home as boxes on a grid, one floor at a time. It doesn't need to be exact; one square is about a foot. Or start from a file: a picture of your floor plan (a photo, a scan, or the plan from a house listing) to trace over, or a floor plan file saved from Home Coordinator.</p>
      <div class="btns"><button class="pill dark" data-act="p-start">Draw a floor plan</button><button class="pill" data-act="p-file">${P.busy ? 'Loading…' : 'Load from a file'}</button></div>${msg}</div>`;
    P.floor = Math.min(P.floor, fl.length - 1);
    const f = fl[P.floor];
    const placed = new Set(fl.flatMap((x) => x.rooms.map((r) => r.area)));
    const chips = ha.areas.filter((a) => !placed.has(a.area_id)).sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => `<button class="chip ${P.pick === a.area_id ? 'on' : ''}" data-act="p-pick" data-a="${esc(a.area_id)}">${esc(a.name)}</button>`).join('');
    const tabs = fl.map((x, i) => `<button class="chip ${i === P.floor ? 'on' : ''}" data-act="p-floor" data-i="${i}">${esc(x.name)}</button>`).join('');
    const modes = `<div class="chips pmode"><button class="chip ${P.mode === 'rooms' ? 'on' : ''}" data-act="p-mode" data-v="rooms">Draw rooms</button><button class="chip ${P.mode === 'dev' ? 'on' : ''}" data-act="p-mode" data-v="dev">Place devices</button></div>`;
    if (P.mode === 'dev') return devEditor(fl, f, tabs, modes, msg);
    const hint = P.pick ? `Drag on the grid to draw <b>${esc(areaName(P.pick))}</b>.` : P.sel ? `<b>${esc(areaName(P.sel))}</b>: drag to move, drag the dot to resize.` : chips ? `Tap a room below, then drag on the grid to draw it${f.image ? ' over the picture' : ''}.` : 'Every room is drawn. Tap one to move or resize it.';
    const picRow = f.image
      ? `<div class="chips pfile"><span class="muted">Picture under ${esc(f.name)}:</span><button class="chip ${f.image.show ? 'on' : ''}" data-act="p-img-show">${f.image.show ? '✓ ' : ''}Also on the House tab</button><button class="chip" data-act="p-file">Replace picture</button><button class="chip" data-act="p-img-del">Remove picture</button><span class="sp"></span><button class="chip" data-act="p-export">Save to a file</button></div>`
      : `<div class="chips pfile"><button class="chip" data-act="p-file">${P.busy ? 'Loading…' : 'Load from a file'}</button><span class="muted">A picture of ${esc(f.name)} to trace over, or a saved floor plan file.</span><span class="sp"></span><button class="chip" data-act="p-export">Save to a file</button></div>`;
    return `<div class="sblock pedit"><h4>Your floor plan</h4>${modes}<div class="chips">${tabs}<button class="chip" data-act="p-add-floor">＋ Floor</button><button class="chip" data-act="p-rename-floor">Rename floor</button>${fl.length > 1 ? '<button class="chip" data-act="p-del-floor">Remove floor</button>' : ''}<span class="sp"></span>${P.sel ? '<button class="chip" data-act="p-del-room">Remove room</button>' : ''}<button class="chip" data-act="p-done">Done</button></div>
      <p class="shint">${hint}</p>${msg}
      <div class="pwrap">${svg(f, { editing: true })}</div>
      ${chips ? `<div class="chips pchips">${chips}</div>` : ''}${picRow}</div>`;
  }
  function devEditor(fl, f, tabs, modes, msg) {
    const placed = placedDevs();
    const room = P.sel && f.rooms.some((r) => r.area === P.sel) ? P.sel : null;
    const list = room ? devicesIn(room).filter((id) => !placed.has(id)) : [];
    const chips = list.map((id) => `<button class="chip ${P.dpick === id ? 'on' : ''}" data-act="p-dpick" data-id="${esc(id)}"><svg class="dico" viewBox="0 0 24 24">${ICON[devKind(id, st(id))]}</svg>${esc(fname(id))}</button>`).join('');
    const hint = P.dpick ? `Tap the spot for <b>${esc(fname(P.dpick))}</b>.`
      : P.dsel ? `<b>${esc(fname(P.dsel))}</b>: drag to move it.`
      : room ? (list.length ? `Tap one of ${esc(areaName(room))}'s devices below, then tap where it is.` : `Everything in ${esc(areaName(room))} is placed. Tap another room.`)
      : f.rooms.length ? 'Tap a room to see its devices.' : 'Draw rooms first, then place their devices.';
    return `<div class="sblock pedit"><h4>Your floor plan</h4>${modes}<div class="chips">${tabs}<span class="sp"></span>${P.dsel ? '<button class="chip" data-act="p-del-dev">Remove device</button>' : ''}<button class="chip" data-act="p-done">Done</button></div>
      <p class="shint">${hint}</p>${msg}
      <div class="pwrap">${svg(f, { editing: true })}</div>
      ${chips ? `<div class="chips pchips">${chips}</div>` : room ? '' : ''}</div>`;
  }
  function save() { ctx.changed(); }
  function newFloor(name) { return { id: 'f' + Math.random().toString(36).slice(2, 8), name, rooms: [] }; }
  const floorName = (n) => ['Main floor', 'Upstairs', 'Basement', 'Third floor'][n] || `Floor ${n + 1}`;

  // ---- loading from a file ----------------------------------------------------------------------------------------
  // One hidden file input, kept outside the page so a redraw while the picker is open doesn't lose it. The tap that
  // opens it runs inside the click (iPad Safari only opens a picker from a tap).
  let input = null;
  function pickFile() {
    if (!input) {
      input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*,.svg,.json,application/json' });
      input.style.display = 'none';
      input.addEventListener('change', () => { const f = input.files?.[0]; input.value = ''; if (f) loadFile(f); });
      document.body.appendChild(input);
    }
    input.click();
  }
  async function loadFile(file) {
    P.msg = ''; P.busy = true; render();
    try {
      if (/\.json$/i.test(file.name) || file.type === 'application/json') P.msg = importPlan(JSON.parse(await file.text()));
      else if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') P.msg = "A PDF can't be loaded directly. Take a screenshot of the floor plan and load that picture instead.";
      else await loadPicture(file);
    } catch (e) { P.msg = e?.message ? `Couldn't load that file: ${e.message}` : "Couldn't load that file."; }
    P.busy = false; render();
  }
  // Shrink the picture to at most 2000 px across on a white background (transparent PNGs and SVGs included) and
  // send it as a JPEG.
  async function loadPicture(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("that isn't a picture this browser can open")); i.src = url; });
      let w = img.naturalWidth || 1600, h = img.naturalHeight || 1000;
      const k = Math.min(1, 2000 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      const data = c.toDataURL('image/jpeg', 0.85);
      const s = ctx.settings();
      if (!s.floorPlan?.floors?.length) { s.floorPlan = { floors: [newFloor(floorName(0))] }; P.floor = 0; }
      const id = s.floorPlan.floors[P.floor].id;
      const r = await ctx.postJson('settings/floor-image', { id, data });
      if (!r.ok) throw new Error(r.error || 'the Home Coordinator server said no');
      const f = floors().find((x) => x.id === id);   // settings may have been reloaded while the picture uploaded
      if (!f) throw new Error('that floor was removed meanwhile');
      f.image = { v: Date.now(), ar: w / h, show: true };
      P.msg = f.rooms.length ? 'Picture loaded under your rooms.' : 'Picture loaded. Now tap a room below and drag over the picture to draw it.';
      P.pick = null; P.sel = null; save();
    } finally { URL.revokeObjectURL(url); }
  }
  // A floor plan file: rooms matched to this Home Assistant's areas by id or name. Replaces the current plan.
  function importPlan(j) {
    const src = Array.isArray(j?.floors) ? j.floors : Array.isArray(j?.floorPlan?.floors) ? j.floorPlan.floors : null;
    if (!src) throw new Error("it isn't a floor plan file (it needs a list of floors)");
    const byName = new Map(ha.areas.map((a) => [a.name.trim().toLowerCase(), a.area_id]));
    const ids = new Set(ha.areas.map((a) => a.area_id));
    const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
    const used = new Set(), skipped = [];
    const floors = src.slice(0, 6).map((f, i) => ({ ...newFloor(String(f?.name || floorName(i)).slice(0, 30)), rooms: (Array.isArray(f?.rooms) ? f.rooms : []).map((r) => {
      const area = ids.has(r?.area) ? r.area : byName.get(String(r?.name || r?.area || '').trim().toLowerCase());
      if (!area || used.has(area)) { skipped.push(r?.name || r?.area || '?'); return null; }
      used.add(area);
      const x = n(r.x, 0, GW - 1), y = n(r.y, 0, GH - 1);
      return { area, x, y, w: n(r.w, 1, GW - x), h: n(r.h, 1, GH - y) };
    }).filter(Boolean) }));
    // Devices match by entity id, else by name.
    const byFname = new Map(Object.keys(ha.states).map((id) => [fname(id).toLowerCase(), id]));
    const usedDev = new Set();
    let devSkipped = 0;
    floors.forEach((f, i) => { f.devices = (Array.isArray(src[i]?.devices) ? src[i].devices : []).map((x) => {
      const id = st(x?.id) ? x.id : byFname.get(String(x?.name || '').trim().toLowerCase());
      if (!id || usedDev.has(id) || !devKind(id, st(id))) { devSkipped++; return null; }
      usedDev.add(id);
      return { id, x: Math.max(0.5, Math.min(GW - 0.5, Number(x.x) || 0)), y: Math.max(0.5, Math.min(GH - 0.5, Number(x.y) || 0)) };
    }).filter(Boolean); });
    if (!floors.length) throw new Error('it has no floors');
    // Pictures stay with the floor they were loaded for, when the file's floor has the same name.
    const old = floors.map((f) => (plan()?.floors || []).find((o) => o.image && o.name.toLowerCase() === f.name.toLowerCase()));
    floors.forEach((f, i) => { if (old[i]) { f.id = old[i].id; f.image = old[i].image; } });
    ctx.settings().floorPlan = { floors };
    P.floor = 0; P.pick = null; P.sel = null; save();
    const got = floors.reduce((t, f) => t + f.rooms.length, 0), devs = floors.reduce((t, f) => t + f.devices.length, 0);
    return `Loaded ${floors.length} floor${floors.length > 1 ? 's' : ''} with ${got} room${got === 1 ? '' : 's'}${devs ? ` and ${devs} device${devs === 1 ? '' : 's'}` : ''}.` + (devSkipped ? ` ${devSkipped} device${devSkipped === 1 ? '' : 's'} didn't match.` : '') + (skipped.length ? ` Skipped ${skipped.length} that don't match a Home Assistant area: ${skipped.slice(0, 6).join(', ')}${skipped.length > 6 ? '…' : ''}.` : '');
  }
  // Save the plan as a file: a backup, or a start for another house (rooms carry their names too).
  function exportPlan() {
    const out = { homeOsFloorPlan: 1, grid: [GW, GH], floors: floors().map((f) => ({ name: f.name, rooms: f.rooms.map((r) => ({ area: r.area, name: areaName(r.area), x: r.x, y: r.y, w: r.w, h: r.h })),
      devices: (f.devices || []).map((x) => ({ id: x.id, name: fname(x.id), x: x.x, y: x.y })) })) };
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' })), download: 'floor-plan.json' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    P.msg = 'Saved floor-plan.json to your downloads.'; render();
  }

  async function tap(d) {
    const fp = plan();
    switch (d.act) {
      case 'p-start': ctx.settings().floorPlan = { floors: [newFloor('Main floor')] }; P.floor = 0; P.pick = null; P.sel = null; save(); return true;
      case 'p-floor': P.floor = Number(d.i); P.sel = null; P.msg = ''; render(); return true;
      case 'p-add-floor': fp.floors.push(newFloor(floorName(fp.floors.length))); P.floor = fp.floors.length - 1; P.sel = null; P.msg = ''; save(); return true;
      case 'p-file': if (!P.busy) pickFile(); return true;
      case 'p-export': exportPlan(); return true;
      case 'p-img-show': { const im = fp.floors[P.floor].image; if (im) { im.show = !im.show; save(); } return true; }
      case 'p-img-del': { const f = fp.floors[P.floor]; ctx.postJson('settings/floor-image-remove', { id: f.id }).catch(() => {}); f.image = null; P.msg = ''; save(); return true; }
      case 'p-rename-floor': ctx.setSheet({ kind: 's-floor', name: fp.floors[P.floor].name }); render(); setTimeout(() => document.getElementById('pfname')?.focus(), 50); return true;
      case 'p-rename-floor-save': { const v = document.getElementById('pfname')?.value.trim(); ctx.setSheet(null); if (v) { fp.floors[P.floor].name = v.slice(0, 30); save(); } else render(); return true; }
      case 'p-del-floor': { const [f] = fp.floors.splice(P.floor, 1); if (f?.image) ctx.postJson('settings/floor-image-remove', { id: f.id }).catch(() => {}); P.floor = 0; P.sel = null; save(); return true; }
      case 'p-mode': P.mode = d.v; P.pick = null; P.dpick = null; P.dsel = null; P.msg = ''; render(); return true;
      case 'p-dpick': P.dpick = P.dpick === d.id ? null : d.id; P.dsel = null; render(); return true;
      case 'p-del-dev': fp.floors[P.floor].devices = (fp.floors[P.floor].devices || []).filter((x) => x.id !== P.dsel); P.dsel = null; save(); return true;
      case 'p-pick': P.pick = P.pick === d.a ? null : d.a; P.sel = null; render(); return true;
      case 'p-del-room': fp.floors[P.floor].rooms = fp.floors[P.floor].rooms.filter((r) => r.area !== P.sel); P.sel = null; save(); return true;
      case 'p-done': P.pick = null; P.sel = null; P.dpick = null; P.dsel = null; P.mode = 'rooms'; P.msg = ''; ctx.done(); return true;
    }
    return false;
  }

  // Pointer handling on the editor's SVG. Coordinates go through the SVG's own transform, so the stage's scaling
  // (fit to the tablet) doesn't matter.
  const pt = (el, ev) => { const m = el.getScreenCTM().inverse(); const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m); return { x: p.x, y: p.y }; };
  const snap = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
  function attach(stage) {
    stage.addEventListener('pointerdown', (ev) => {
      const el = ev.target.closest('svg.plan.edit');
      if (!el) return;
      ev.preventDefault();
      const f = floors()[P.floor];
      const p = pt(el, ev);
      const g = ev.target.closest('.proom');
      const tenth = (v, hi) => Math.max(0.5, Math.min(hi - 0.5, Math.round(v * 10) / 10));
      if (P.mode === 'dev') {
        const dv = ev.target.closest('.pdev');
        if (dv) { const it = f.devices.find((x) => x.id === dv.dataset.dev); P.dsel = it.id; P.dpick = null; P.drag = { kind: 'dev', it, el }; }
        else if (P.dpick) {
          f.devices = f.devices || [];
          f.devices.push({ id: P.dpick, x: tenth(p.x, GW), y: tenth(p.y, GH) });
          P.dsel = null; P.dpick = null; save(); return;
        } else if (g) { P.sel = g.dataset.area; P.dsel = null; render(); return; }
        else { if (P.dsel || P.sel) { P.dsel = null; P.sel = null; render(); } return; }
        P.dragging = true; el.setPointerCapture?.(ev.pointerId); redraw(); return;
      }
      if (ev.target.dataset.handle && P.sel) { const r = f.rooms.find((x) => x.area === P.sel); P.drag = { kind: 'size', r, el }; }
      else if (g && !P.pick) {
        const r = f.rooms.find((x) => x.area === g.dataset.area);
        if (P.sel !== r.area) { P.sel = r.area; render(); return; }
        P.drag = { kind: 'move', r, el, dx: p.x - r.x, dy: p.y - r.y };
      } else if (P.pick) {
        const x = snap(Math.floor(p.x), 0, GW - 1), y = snap(Math.floor(p.y), 0, GH - 1);
        const r = { area: P.pick, x, y, w: 1, h: 1 };
        f.rooms.push(r); P.drag = { kind: 'draw', r, el, x0: x, y0: y };
        P.sel = P.pick; P.pick = null;
      } else { if (P.sel) { P.sel = null; render(); } return; }
      P.dragging = true;
      el.setPointerCapture?.(ev.pointerId);
      redraw();
    });
    stage.addEventListener('pointermove', (ev) => {
      if (!P.drag) return;
      const { r } = P.drag, el = document.querySelector('svg.plan.edit') || P.drag.el, p = pt(el, ev);   // redraw() replaces the SVG
      if (P.drag.kind === 'dev') { const t = (v, hi) => Math.max(0.5, Math.min(hi - 0.5, Math.round(v * 10) / 10)); P.drag.it.x = t(p.x, GW); P.drag.it.y = t(p.y, GH); }
      else if (P.drag.kind === 'move') { r.x = snap(p.x - P.drag.dx, 0, GW - r.w); r.y = snap(p.y - P.drag.dy, 0, GH - r.h); }
      else if (P.drag.kind === 'size') { r.w = snap(p.x - r.x, 2, GW - r.x); r.h = snap(p.y - r.y, 2, GH - r.y); }
      else { const x1 = snap(p.x, 0, GW), y1 = snap(p.y, 0, GH); r.x = Math.min(P.drag.x0, x1); r.y = Math.min(P.drag.y0, y1); r.w = Math.max(1, Math.abs(x1 - P.drag.x0)); r.h = Math.max(1, Math.abs(y1 - P.drag.y0)); }
      redraw();
    });
    const end = () => {
      if (!P.drag) return;
      const { r } = P.drag;
      if (r && (r.w < 2 || r.h < 2)) { r.w = Math.max(r.w, 6); r.h = Math.max(r.h, 5); r.x = Math.min(r.x, GW - r.w); r.y = Math.min(r.y, GH - r.h); }   // a tap draws a starter box
      P.drag = null; P.dragging = false;
      save();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  }
  function redraw() {
    const wrap = document.querySelector('.pwrap');
    if (wrap) wrap.innerHTML = svg(floors()[P.floor], { editing: true });
  }

  // ---- the House tab with a plan ------------------------------------------------------------------------------
  const H = { floor: 0 };
  function houseScreen(status, scenes) {
    const fl = floors();
    H.floor = Math.min(H.floor, fl.length - 1);
    const tabs = fl.length > 1 ? fl.map((x, i) => `<button class="chip ${i === H.floor ? 'on' : ''}" data-act="p-hfloor" data-i="${i}">${esc(x.name)}</button>`).join('') : '';
    const f = fl[H.floor];
    const note = !f.rooms.length ? '<p class="shint pnote">Draw rooms over this picture in Settings › Rooms to make them tappable.</p>' : '';
    return `${ctx.header('House')}${tabs || scenes ? `<div class="chips">${tabs}<span class="sp"></span>${scenes}</div>` : ''}<div class="card pview">${note}${svg(f, { status })}</div>`;
  }
  function houseTap(d) {
    if (d.act === 'p-hfloor') { H.floor = Number(d.i); render(); return true; }
    if (d.act === 'p-dev') {
      const k = devKind(d.id, st(d.id));
      if (['light', 'switch', 'fan'].includes(k)) { ha.callService(k, 'toggle', { entity_id: d.id }).catch(() => {}); return true; }
      ctx.setSheet({ kind: 's-dev', id: d.id }); render(); return true;
    }
    return false;
  }
  const hasPlan = () => floors().some((f) => f.rooms.length || f.image?.show);
  const started = () => floors().length > 0;

  // The card a device opens on the House tab (locks, doors, speakers, thermostats, sensors).
  function devSheet(id) {
    const s = st(id), k = devKind(id, s), L = devLook(id);
    const btn = (label, dom, svc) => `<button class="pill" data-act="p-dev-svc" data-d="${dom}" data-s="${svc}" data-id="${esc(id)}">${label}</button>`;
    const acts = !s ? [] : k === 'lock' ? [s.state === 'locked' ? btn('Unlock', 'lock', 'unlock') : btn('Lock', 'lock', 'lock')]
      : k === 'door' && id.startsWith('cover.') ? [btn('Open', 'cover', 'open_cover'), btn('Close', 'cover', 'close_cover')]
      : k === 'media_player' ? [btn(s.state === 'playing' ? 'Pause' : 'Play', 'media_player', 'media_play_pause')] : [];
    const state = !s ? 'Not in Home Assistant any more' : L.val || (s.attributes.unit_of_measurement ? `${s.state} ${s.attributes.unit_of_measurement}` : s.state.replace(/_/g, ' '));
    return `<div class="sheet" data-act="sheet-close"><div class="card" data-stop><h3>${esc(fname(id))}</h3><p class="devstate">${esc(state)}</p>
      <div class="btns">${acts.join('')}<button class="pill" data-act="sheet-x">Close</button></div></div></div>`;
  }
  async function devService(d) { await ha.callService(d.d, d.s, { entity_id: d.id }).catch(() => {}); setTimeout(render, 300); }

  return { P, editor, tap, attach, houseScreen, houseTap, hasPlan, started, devSheet, devService };
}
