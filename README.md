# Home Coordinator

A family hub for a wall tablet, packaged as a Home Assistant app. Today's events and weather, a week of family
calendars, every room's lights and temperature, music on every speaker (with Music Assistant search), shared
lists, kitchen timers and an AI recipe helper. It runs on your Home Assistant and keeps everything there.

## Install

1. In Home Assistant: **Settings > Apps > App store**, then **⋮ > Repositories**, and add
   `https://github.com/jefairba/home-coordinator`
2. Find **Home Coordinator** in the store, install it, and turn on **Show in sidebar**.
3. Open **Home Coordinator** from the sidebar. A short setup walks through rooms, people, calendars, speakers and lists,
   with guesses already filled in from Home Assistant.
4. For a wall tablet, open the **Tablets** page in Home Coordinator and follow it: the tablet opens
   `http://<your Home Assistant address>:8787` and pairs once with a six-digit code.

Works on Home Assistant OS or Supervised, on a Raspberry Pi 4/5 (aarch64) or an x86-64 machine.

## What it needs

- Nothing to paste to get started: the app signs in to Home Assistant with its own token.
- Calendars are iCal links (a Google calendar's secret address, a school or team calendar, an Apple share link).
- Optional: Music Assistant for music search and favorites, and a Claude, ChatGPT or Gemini API key for Recipes.

The app's **Documentation** tab (in Home Assistant) has the details.

## License

MIT
