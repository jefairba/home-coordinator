# Changelog

## 1.0.6

- The 3D map card is much lighter. Home Coordinator used to hand the card a fresh copy of every Home Assistant state
  once a second, so the map rebuilt itself every second even when nothing had changed, and every state change copied
  the whole state list. Now the card gets new states only when something changed (at most about twice a second), and
  bursts of changes are grouped. A Pi should feel noticeably quicker on the House tab.

## 1.0.5

- Music "Listening as" now follows your profiles. In Calendar > Profiles, edit a person and type their Music Assistant
  user name. Everyone who has one gets a "Listening as" button on Music, with their profile name, and favorites,
  playlists and search switch to that person's Music Assistant account. The app options still work too.

## 1.0.4

- Your own House map card: Settings > Rooms has a new **Custom cards folder** setting. Card files in that folder
  (`house-os-card.js`, `house-os-power-card.js`, any other `.js`) are read from your Home Assistant every time the
  page loads, so a custom 3D map can live on your own setup, never in the app, and editing a file needs no update.
  The default folder is `/share/home-coordinator/cards/`; any folder inside `/share` works. Settings shows which files were
  found and whether each loaded.

## 1.0.3

- New icon (a house with signal waves) in the sidebar and the app store, and a logo on the app's page.

## 1.0.2

- Setup lists one row per speaker (Music Assistant's copy when it has one).
- The Climate step says how to add a weather service (Met.no) when there isn't one.
- Floor plans: load a picture or a plan file, place devices on the plan, room labels that fit; drawing or loading a
  plan makes it the House tab's view.

## 1.0.1

- Moving from another hub: the first-start import also takes `secrets.json` (the Recipes key) and `pairing.json`
  (tablets stay paired).

## 1.0.0

- First public release: Today, Calendar and Family settings (iCal links), House (room cards or a floor plan you
  draw), Music (any speaker; Music Assistant search, library and favorites), Lists (any Home Assistant to-do list),
  kitchen timers, Recipes (Claude, ChatGPT or Gemini key), first-run setup, and tablet pairing.
