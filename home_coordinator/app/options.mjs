// Settings when the hub runs as a Home Assistant app (formerly add-on). Imported first by server.mjs, so the
// environment is in place before the other modules read it. Outside HA (Docker, DEV=1) this does nothing.
//
// - The Supervisor passes SUPERVISOR_TOKEN; with homeassistant_api: true in config.yaml it signs the app in to HA
//   at http://supervisor/core, so there is no long-lived token to paste.
// - The app's options (Settings > Apps > Home Coordinator > Configuration) arrive in /data/options.json.
// - First start only: files dropped in /share/home-coordinator/import/ (family.json, recipes.json, settings.json, secrets.json,
//   pairing.json) are copied into /data,
//   so a hub that ran elsewhere keeps its calendars, profiles, hot lunches and recipe box. Each copied file is
//   renamed to *.imported so it isn't applied twice.
import { readFile, copyFile, rename, access } from 'node:fs/promises';
import { join } from 'node:path';
import { setDefaultResultOrder } from 'node:dns';

// Prefer IPv4 when a host has both. On a network with no working IPv6 route out (seen on a Raspberry Pi), Google's IPv6
// address made calendar downloads hang until they timed out. Harmless where IPv6 works.
setDefaultResultOrder('ipv4first');

export const IN_HA_APP = !!process.env.SUPERVISOR_TOKEN;
const DATA = '/data';
const IMPORT = process.env.IMPORT_DIR || '/share/home-coordinator/import';

if (IN_HA_APP) {
  // Set these before the first await: a module with top-level await doesn't hold back its siblings, so
  // family.mjs, recipes.mjs and pairing.mjs can read the environment as soon as this module pauses.
  process.env.FAMILY_FILE ||= join(DATA, 'family.json');
  process.env.RECIPE_FILE ||= join(DATA, 'recipes.json');
  process.env.PAIRING_FILE ||= join(DATA, 'pairing.json');
  process.env.SETTINGS_FILE ||= join(DATA, 'settings.json');
  process.env.SECRETS_FILE ||= join(DATA, 'secrets.json');
  let opts = {};
  try { opts = JSON.parse(await readFile(join(DATA, 'options.json'), 'utf8')); } catch {}
  if (opts.anthropic_api_key && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = opts.anthropic_api_key;
  if (opts.require_pairing === false) process.env.PAIRING = '0';
  if (opts.music_assistant_user && !process.env.MUSIC_USER) process.env.MUSIC_USER = String(opts.music_assistant_user).trim();
  if (Array.isArray(opts.music_assistant_users) && !process.env.MUSIC_USERS) process.env.MUSIC_USERS = opts.music_assistant_users.map((u) => String(u).trim()).filter(Boolean).join(',');
  for (const name of ['family.json', 'recipes.json', 'settings.json', 'secrets.json', 'pairing.json']) {
    const from = join(IMPORT, name), to = join(DATA, name);
    try { await access(to); continue; } catch {}                 // /data already has one: never overwrite
    try { await access(from); } catch { continue; }
    try {
      await copyFile(from, to);
      await rename(from, from + '.imported');
      console.log(`imported ${name} from ${IMPORT}`);
    } catch (e) { console.log(`couldn't import ${name}:`, e.message); }
  }
}
