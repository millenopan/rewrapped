# Rewrapped

Your whole Spotify history as a dashboard and a tap-through story, like
Wrapped but for every year since you joined. Built from Spotify's "Extended
streaming history" export, and it runs entirely on your computer.

- Top songs, artists and albums for every year and all time
- Listening by hour, streaks, biggest days, trips abroad, comebacks
- A story for each year, with 30-second song previews
- Your data never leaves your computer

![Clicking through the Rewrapped dashboard: an artist page, a song preview and every section, shown with made-up demo data](docs/demo.webp)

<sub>Shown with the built-in demo data: made-up artists and songs, with covers from free Unsplash photos (credits in <code>tools/demo_photos.json</code>).</sub>

## 1. Get your data from Spotify

1. Open Spotify's [Privacy settings](https://www.spotify.com/account/privacy/) and sign in.
2. Tick **Extended streaming history** and press **Request data**.
3. Confirm with the link Spotify emails you.
4. Wait for the "your data is ready" email: usually a few days, at most about 30.
5. Download **my_spotify_data.zip**. Don't unzip it.

## 2. Get Rewrapped

### Option 1: the app (easiest)

From [Releases](https://github.com/millenopan/rewrapped/releases/latest), download
`Rewrapped-Windows.zip`, `Rewrapped-Mac-AppleSilicon.zip` (M1 and newer) or
`Rewrapped-Mac-Intel.zip`, unzip it and open Rewrapped. It isn't signed by
Microsoft or Apple, so the first time:

- **Windows:** at "Windows protected your PC", click **More info**, then **Run anyway**.
- **Mac:** move Rewrapped to Applications and open it. When macOS says it can't
  check the app, go to **System Settings → Privacy & Security** and click **Open Anyway**.

### Option 2: from the source

Click **Code → Download ZIP** and unzip it. You need
[Python](https://www.python.org/downloads/) 3.11 or newer (on Windows, tick
"Add python.exe to PATH" when installing). Then:

| System  | Do this |
|---------|---------|
| Windows | Double-click `start.bat` |
| Mac     | Double-click `start.command` (the first time, right-click it and choose **Open**) |
| Linux   | Run `./start.sh` |

The first start installs what Rewrapped needs, which takes a minute or two.

### Time zone (optional)

Rewrapped guesses your home time zone and country
from where you listen most. If it's wrong, put a `config.json` in the
Rewrapped folder (or, for the app, in its data folder, under Privacy) and click **Rebuild**:

```json
{ "timezone": "America/New_York", "home_country": "US" }
```

## 3. Use it

Rewrapped opens in your browser. Drop `my_spotify_data.zip` on the page and
it does the counting in about a minute. Covers take longer to look up the first
time, but you can open your dashboard meanwhile.

To stop, click **Stop Rewrapped** at the bottom of the page. Your stats are
still there next time. For a newer export, click **Rebuild** and choose
**Import it instead**.

## Privacy

Everything runs on your computer, and your export is never uploaded. Rewrapped
only goes online for song covers and previews (Spotify's public embed pages),
song popularity (Deezer's public API) and fonts (Google Fonts). No account or
sign-in needed.

Your data lives next to the start scripts, or for the app in
`%LOCALAPPDATA%\Rewrapped` (Windows) or `~/Library/Application Support/Rewrapped`
(Mac). Delete that folder to remove everything.

## Disclaimer

Rewrapped is an independent project. It is not affiliated with, endorsed by or
connected to Spotify. Spotify and Wrapped are trademarks of Spotify AB.
