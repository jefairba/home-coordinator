# Changelog

## 1.0.7

Wake and refresh
- Waking the iPad no longer shows stale data for a long time. When the page is shown again it checks the connection to
  Home Assistant right away, and if it died while the iPad slept it reconnects at once (it used to wait for the browser
  to notice, then wait 3 more seconds). While the screen is on, a light check every 20 seconds catches a dead connection.
- A reconnect only downloads the current states. The entity, device and area lists are read once (and again after 30
  minutes), which is most of what a reconnect used to cost on a Pi.
- On wake the calendar, forecast, groceries and the open list are re-read immediately, instead of waiting for their
  10 and 30 minute timers (the iPad pauses timers while it sleeps).
- The server drops browsers that went to sleep without saying goodbye, so a sleeping iPad no longer keeps a Home Assistant
  connection busy.
- Settings > Connection shows how the last few wakes went (check, connect, states, time until the screen was refreshed).

Music
- Music refreshes by itself: a new Spotify account, favorite, playlist or "Listening as" person shows up when you open
  Music (if it has been a minute), on wake, and within 10 minutes otherwise. Before, favorites were kept 10 minutes and
  the service buttons and each person's Playlists, Radio, Albums and Artists until the page was reloaded. A new ↻ button on
  Find music refreshes it right now.
- Sort Playlists, Radio, Albums and Artists: A–Z, Z–A, Newest, Recently played, Most played, Random (and Year for albums).
  "Recently played" and "Most played" count plays through Music Assistant, not plays inside the Spotify app.
- A ⋯ button on every item: Play now, Shuffle, Play next, Add to queue, or Radio (similar music). Tapping the item itself
  still plays it straight away. Radio only works for services that offer it; otherwise you get a short message.
- Now Playing has Shuffle and Repeat buttons (repeat cycles off, all, one).
- Up next (a button next to Favorites in Find music) lists what is queued after the current song. Tap one to jump to it,
  ▲ ▼ to reorder, ✕ to remove. If it stays empty, Settings > Connection shows what Music Assistant sent back.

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
