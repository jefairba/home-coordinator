// Sample calendar for the offline preview (DEV=1). Made-up people and events, shaped like /cal's real answer.
const CATS = [
  ['p1', 'Parent 1', '#00526D', true], ['p2', 'Parent 2', '#A8D4D3', true], ['p3', 'Kid 1', '#D5B6EC', true], ['p4', 'Kid 2', '#1cf30b', true],
  ['p5', 'Kid 3', '#4A86E7', true], ['p6', 'Kid 4', '#F691B2', true], ['school', 'School Calendar', '#fdb305', false],
  ['home', 'Household Events', '#82d7dd', false], ['unc', 'Uncategorized', '#CBBCBF', false],
].map(([id, name, color, person]) => ({ id, name, color, person, avatar: null }));
// [day offset, start "HH:MM" or null for all day, minutes, title, who]
const SAMPLE = [
  [0, '09:00', 90, 'Team practice', ['p4']], [0, '12:30', 120, 'Birthday party', ['p6']], [0, '16:00', 90, 'Ballet', ['p3']],
  [0, '18:30', 150, 'Dinner with neighbors', ['home']], [1, '10:00', 90, 'Scouts', ['p5']], [1, '11:30', 60, 'Brunch', ['home']],
  [1, null, 0, 'Trash night', ['home']], [2, null, 0, 'Red day', ['school']], [2, '17:00', 60, 'Pointe', ['p3']],
  [2, '15:15', 45, 'Dentist', ['p1']], [3, null, 0, 'White day', ['school']], [3, '18:00', 90, 'Game · away', ['p4']],
  [3, '16:30', 30, 'Ortho', ['p6']], [4, null, 0, 'Red day', ['school']], [4, '17:30', 60, 'Flag football', ['p5']],
  [5, '19:00', 90, 'Winter concert', ['school']], [5, '19:00', 90, 'Book club', ['p2']], [5, '18:00', 90, 'Training', ['p4']],
  [6, null, 0, 'Early release', ['school']], [6, '18:00', 60, 'Pizza night', ['home', 'p5', 'p6']],
];
const LUNCH = [[0, ['p3'], 'Burger bar'], [0, ['p4'], 'Hot dogs'], [2, ['p3'], ''], [2, ['p4'], ''], [4, ['p6'], 'Chicken nuggets']];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function sampleCalendar() {
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const day = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };
  const events = SAMPLE.map(([n, t, mins, title, who], i) => {
    if (!t) { const s = day(n); return { id: `s${i}`, title, allDay: true, start: `${ymd(s)}T00:00:00.000Z`, end: `${ymd(day(n + 1))}T00:00:00.000Z`, who, location: '', cal: '' }; }
    const s = day(n); const [h, m] = t.split(':').map(Number); s.setHours(h, m);
    return { id: `s${i}`, title, allDay: false, start: s.toISOString(), end: new Date(s.getTime() + mins * 60000).toISOString(), who, location: '', cal: '' };
  });
  // One sample with details, for the event sheet.
  const bp = events.find((e) => e.title === 'Birthday party');
  if (bp) Object.assign(bp, { location: 'Trampoline park, 12 Example Rd', cal: "Kids' Calendar", notes: 'Drop off at 12:30, pick up at 2:30.\nBring socks with grips. Gift is in the hall closet.' });
  return { status: { state: 'ok', message: '' }, categories: CATS, events, lunches: LUNCH.map(([n, who, dish]) => ({ date: ymd(day(n)), who, dish })) };
}
