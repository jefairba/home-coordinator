# Home Coordinator

A family hub for a wall tablet: Today, House, Calendar, Music, Recipes, Lists and Timers.

## Open it

- **On a computer:** click **Home Coordinator** in the Home Assistant sidebar. You're already signed in.
- **On a tablet:** open `http://<the Pi's IP address>:8787` (Settings > System > Network shows it; `homeassistant.local` often doesn't work on tablets). The first time,
  it asks for a six-digit code. Get it from **Tablets** (bottom right of Home Coordinator in the sidebar). The tablet stays
  paired after that; forget a lost tablet on the same page.
  - iPad: Safari, then Share > Add to Home Screen for full screen.
  - Android: Fully Kiosk Browser with that address as its start page.

## First-run setup and Settings

The first time you open Home Coordinator from the sidebar, a short setup walks through it: rooms, people, calendars,
speakers, thermostats, doors, lists and which tabs to show. Home Coordinator has already looked at Home Assistant, so most
steps are checking its guesses. **Finish later** keeps the guesses, and tablets use them meanwhile.

Everything is in the **Settings** tab (the gear) afterwards, and **Run setup again** is there too.

- **Rooms** are Home Assistant areas. Add or rename them in Home Assistant (Settings > Areas, labels & zones) and
  put your lights in them; the House tab shows a card per room with its lights and temperature.
- **Floor plan** (Settings > Rooms > Draw a floor plan): tap a room, then drag on the grid to draw it. Drag a room
  to move it and its corner dot to resize it; add a floor for upstairs or the basement. The House tab then shows the
  plan, with rooms lit up when their lights are on. One square is about a foot, but it doesn't need to be exact.
- **People** can come straight from Home Assistant's people with one tap.
- **Scenes** on Today and House are the ones with Home Assistant's **Favorite** label.
- **Recipes** (Settings > Features): switch it on, pick Claude, ChatGPT or Gemini, get a key from its website,
  paste it and tap **Test and save**. The key stays on your Home Assistant. No restart needed.
- **Kitchen timers** (Settings > Features): switching it on creates three timer helpers in Home Assistant
  (Kitchen timer 1 to 3, each with a name helper).

## Options

- **Tablets pair first** (on): leave it on unless your network is only yours.
- **Anthropic API key**: an older way to give Recipes a key. Settings > Features > Recipes is easier, and a key
  pasted there wins.

## Music Assistant user

Music Assistant keeps favorites per user. Type your Music Assistant user name in Home Coordinator's Settings > Speakers
(it shows once Music Assistant is connected). The app's **Music Assistant user** option still works; Settings wins.

For everyone else in the house: in Music Assistant > Settings > Users, add a user for each person. To give someone their own Spotify, add Spotify again as another music provider signed in to their account, then set that user's provider filter to it (and remove it from the others). Put their user names in **More Music Assistant users**. The Music tab then shows "Listening as" buttons; heart favorites in Music Assistant while signed in as that person.

## Your own House map card (optional)

The House tab can show a custom map card instead of room cards or the floor plan. Put `house-os-card.js` (and
optionally `house-os-power-card.js`, or other `.js` cards) in `/share/home-coordinator/cards/`, then pick **3D map** under
Settings > Rooms. To keep them somewhere else, change **Custom cards folder** on that same page (any folder inside
`/share`). The files are read from that folder every time the page loads, so you can edit one and just reload; there
is nothing to update or restart. Settings lists the files it found and whether each one loaded. The cards stay on your
Home Assistant; they aren't part of the app. Only put files there that you trust, because they run inside the page.

## Moving a hub that ran elsewhere

Before the first start, put `family.json`, `recipes.json`, `settings.json`, `secrets.json` and `pairing.json` from the old hub in `/share/home-coordinator/import/`
(the Samba share's `share` folder). Home Coordinator copies them into its own storage once and renames them `*.imported`.

## Lists: pick your list service

The Lists tab shows every to-do list Home Assistant has. Home Coordinator doesn't talk to a list service itself, so link your family's list service to Home Assistant first (Settings > Devices & services > Add integration):

- **Google Tasks** (an Android family): needs your own Google sign-in key. In the Google Cloud console, create a project, enable the Google Tasks API, set the OAuth consent screen to External and publish it, then create an OAuth client ID (Web application, redirect `https://my.home-assistant.io/redirect/oauth`). Add the Google Tasks integration and paste the client ID and secret.
- **Todoist** (a mixed Android and iPhone family): copy the API token from Todoist > Settings > Integrations > Developer, and add the Todoist integration.
- **Apple Reminders** (an iPhone family): on an iPhone or iPad that stays home, open the Home Assistant app > Settings > Reminders sync, and link each shared Reminders list to a Home Assistant to-do list (the Shopping list works well for groceries).
- **Home Assistant's own lists** (no account): add the Local To-do integration once per list. Everyone opens them in the Home Assistant app on their phone.

Then reload Home Coordinator. Each list appears on the Lists tab.

## Music (optional: Music Assistant)

Home Coordinator plays to any speaker Home Assistant knows. To search and browse your music services from Home Coordinator, add
Music Assistant first:

1. Settings > Devices & services > Add integration > **Music Assistant**, and let it install the official app
   (a few minutes).
2. When it asks how you'd like to use it, choose **The full Music Assistant experience** (Home Coordinator searches its library).
3. Add each music service and sign in. Each has its own steps, shown in Music Assistant:
   - **Spotify** needs a Spotify **Premium** account and a personal "Soloist" API key: open the Soloist API key page
     from the setup screen (it should open developer.spotify.com), sign in with Spotify, accept the terms, choose
     Generate API Key, and paste it back. It may first ask to download Soloist, Spotify's playback engine. Last,
     pair: in the Spotify app on your phone, same account, play to the device **Music Assistant Pairing**. If that
     device doesn't appear, it's a known Home Assistant network issue; see Music Assistant's Spotify docs
     (music-assistant.io/music-providers/spotify).
     At the end it offers "Use my own Spotify developer key": skip it. The shared key is fine for a household.
   - Apple Music, SiriusXM, TuneIn and others: follow the setup screen for each.
4. Check that your speakers show up under Player providers (Sonos, AirPlay and so on).
5. "Listen away from home" (Music Assistant's remote access) is only for its own phone app away from home. Skip it
   if you already reach Home Assistant remotely (Home Assistant Cloud or Tailscale); Home Coordinator doesn't need it.
