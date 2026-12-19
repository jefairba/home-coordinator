// What Home Coordinator shows. Since 0.10.0 nothing here is one house's: the values come from the Settings tab (saved on the
// server in /data/settings.json), and on a house with no settings yet, from a first guess made from Home Assistant
// (setup.js, detect()). CONFIG is one shared object; applySettings() fills it in place so every module sees the change.
export const CONFIG = {
  weather: null,          // weather.* for the header
  inside: null,           // a climate.* whose current temperature is "Inside"
  climates: [],           // thermostats for the Climate row
  locks: [],              // [[entity_id, name]]
  garage: [],             // garage doors: [[entity_id, name]] (cover.* or binary_sensor.*)
  grid: null,             // a binary_sensor that's on during a power outage (optional)
  battery: null,          // a backup battery % sensor (optional)
  speakers: [],           // [[entity_id, name]], in the order Music lists them
  kitchenSpeaker: null,   // the speaker on the Today screen
  sonos: [],              // kept for old settings; Sonos speakers are found by their HA integration now
  groceries: null,        // the to-do list Today shows as Groceries
  lists: null,            // the to-do lists on the Lists tab (null: every one HA has)
  rooms: [],              // HA area ids for the House tab's room list (empty: every area)
  houseView: 'rooms',     // 'rooms' (a card per room) or 'map' (the built-in 3D map, only for the house it was drawn for)
  features: { house: true, calendar: true, music: true, recipes: false, lists: true, timers: false, lunches: false },
  showTimers: false,
  timers: [],             // timer.* helpers; each has an input_text.<same name>_name helper for its label
  idleSeconds: 120,       // back to Today after two minutes untouched
};

export function applySettings(s) {
  if (!s) return;
  Object.assign(CONFIG, {
    weather: s.weather || null, inside: s.inside || null, climates: s.climates || [],
    locks: s.locks || [], garage: s.garage || [], grid: s.grid || null, battery: s.battery || null,
    speakers: s.speakers || [], kitchenSpeaker: s.mainSpeaker || (s.speakers || [])[0]?.[0] || null, sonos: s.sonos || [],
    groceries: s.groceries || null, lists: s.lists === undefined ? null : s.lists,
    rooms: s.rooms || [], houseView: ['map', 'plan'].includes(s.houseView) ? s.houseView : 'rooms', floorPlan: s.floorPlan || null,
    features: { ...CONFIG.features, ...(s.features || {}) },
    timers: s.timers || [], idleSeconds: s.idleSeconds || 120, musicUser: s.musicUser || '',
  });
  CONFIG.showTimers = !!CONFIG.features.timers && CONFIG.timers.length > 0;
}
