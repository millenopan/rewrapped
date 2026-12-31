"""
Generate a synthetic Spotify export for tests and visual checks.

Every artist, track, URI and number here is made up. The layout and field
names mirror a real export (extended streaming history + account data), so
build.py runs on it unchanged:

    python tools/make_fixture.py            -> fixtures/raw/...
    python build.py --raw fixtures/raw --out fixtures/output

It also writes a few short WAV "previews" (covers come from tools/fixture_art.py)
so the frontend can be checked with artwork and audio, without any network calls.
"""

import json
import math
import random
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "fixtures"
RAW = FIX / "raw"
EXT = RAW / "extended" / "Spotify Extended Streaming History"
ACC = RAW / "account" / "Spotify Account Data"

rng = random.Random(20261230)
B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

WORDS_A = ["Velvet", "Paper", "Neon", "Quiet", "Golden", "Hollow", "Static", "Copper", "Glass",
           "Wild", "Silver", "Midnight", "Electric", "Faded", "Southern", "Prairie", "Amber", "Blue",
           "Highway", "Backroad", "Summer", "Rust", "Canyon", "Broken"]
WORDS_B = ["Harbor", "Lanterns", "Engines", "Sparrows", "Atlas", "Rivers", "Parade", "Machines",
           "Gardens", "Signals", "Echoes", "Satellites", "Wolves", "Arcade", "Motel", "Weather",
           "Orchard", "Avenue", "Saints", "Drive-In", "Revival", "Cowboys", "Radio", "Club"]
SOLO_FIRST = ["Avery", "Brooke", "Caleb", "Dakota", "Emmy", "Grady", "Harper", "Jesse", "Kacey",
              "Logan", "Maddie", "Nash", "Riley", "Sawyer", "Tessa", "Wyatt", "Jada", "Marcus",
              "Kendall", "Reese"]
SOLO_LAST = ["Callahan", "Brooks", "Hayes", "Monroe", "Whitaker", "Delaney", "Ellis", "Sutton",
             "Pierce", "Rhodes", "Bennett", "Lane", "Fisher", "Garrett", "Holloway"]
MC_FIRST = ["Lil", "Young", "DJ", "Big"]
MC_LAST = ["Nova", "Kash", "Remy", "Saint", "Juno", "Static", "Breeze", "Halo"]
# the few artists the demo opens on (made up, like everything here)
FEATURED_ARTISTS = ["Daisy Callahan", "Neon Prairie", "Lil Nova", "The Velvet Highway", "Jesse Monroe"]
FEATURED_TITLES = ["Backroad Summer", "Late Night Text", "Fireflies in July", "Hometown Static",
                   "Paper Hearts", "Neon Rodeo", "Last Call Lights", "Windows Down",
                   "Cherry Cola Sky", "Front Porch Radio"]  # two signature songs per featured artist
TITLE_A = ["Slow", "Bright", "Last", "Paper", "Little", "Endless", "Broken", "Sweet", "Lonely",
           "Golden", "Wild", "Hidden", "Burning", "Easy", "Lucky", "Strange", "Tender", "Friday"]
TITLE_B = ["Light", "Hearts", "Days", "Window", "Weather", "Lines", "Static", "Signal", "Motion",
           "Fever", "Kingdom", "Summer", "Ocean", "Highway", "Morning", "Gravity", "Mirrors", "Nights"]


def b62(n=22):
    return "".join(rng.choice(B62) for _ in range(n))


def make_catalog():
    names = set()
    artists = []
    for i in range(170):
        if i < len(FEATURED_ARTISTS):
            name = FEATURED_ARTISTS[i]
        elif rng.random() < 0.12:
            name = f"{rng.choice(MC_FIRST)} {rng.choice(MC_LAST)}"
        elif rng.random() < 0.45:
            name = f"{rng.choice(SOLO_FIRST)} {rng.choice(SOLO_LAST)}"
        else:
            name = f"{rng.choice(WORDS_A)} {rng.choice(WORDS_B)}"
            if rng.random() < 0.3:
                name = "The " + name
        if name in names:
            continue
        names.add(name)
        artists.append({"name": name, "featured": i < len(FEATURED_ARTISTS), "albums": []})

    for ai, a in enumerate(artists):
        for _ in range(rng.choice([1, 1, 2, 2, 3])):
            album_name = f"{rng.choice(TITLE_A)} {rng.choice(TITLE_B)}"
            tracks = []
            for t in range(rng.randint(6, 13)):
                if a["featured"] and not a["albums"] and t < 2:
                    title = FEATURED_TITLES[ai * 2 + t]
                else:
                    title = f"{rng.choice(TITLE_A)} {rng.choice(TITLE_B)}"
                    if rng.random() < 0.08:
                        title += f" (feat. {rng.choice(SOLO_FIRST)} {rng.choice(SOLO_LAST)})"
                if t == 0 and not a["featured"] and rng.random() < 0.15:
                    title = "Intro"
                tracks.append({
                    "title": title,
                    "uri": "spotify:track:" + b62(),
                    "dur": rng.randint(105_000, 330_000) if rng.random() > 0.03 else rng.randint(420_000, 900_000),
                    "artist": a["name"], "album": album_name,
                })
            a["albums"].append({"name": album_name, "tracks": tracks})

    # same album title by two different artists — must stay separate
    for a in artists[20:22]:
        a["albums"][0]["name"] = "Greatest Hits"
        for t in a["albums"][0]["tracks"]:
            t["album"] = "Greatest Hits"
    # same song title by two different artists — must stay separate
    for a in artists[6:9]:
        a["albums"][0]["tracks"][1]["title"] = "Home"
    # the same song released twice (single + album) under two URIs
    a = artists[3]
    single = dict(a["albums"][0]["tracks"][2], uri="spotify:track:" + b62(), album=a["albums"][0]["tracks"][2]["title"])
    a["albums"].append({"name": single["album"], "tracks": [single]})
    return artists


PODCASTS = [
    ("Signal & Noise", 40), ("The Long Read Aloud", 55), ("Five Minute Physics", 8),
]

PLATFORMS = [
    ("iOS 17.2 (iPhone15,3)", 0.55), ("Windows 10 (10.0.19045; x64; AppX)", 0.22),
    ("web_player windows 10;chrome 120.0.0.0;desktop", 0.06),
    ("Partner sonos_s22 Sonos;Era 100", 0.07), ("android", 0.04), ("cast_tv", 0.06),
]


def weighted(items):
    r, acc = rng.random() * sum(w for _, w in items), 0
    for it, w in items:
        acc += w
        if r <= acc:
            return it
    return items[-1][0]


def main():
    artists = make_catalog()
    start = datetime(2020, 8, 14, tzinfo=timezone.utc)
    end = datetime(2026, 12, 20, tzinfo=timezone.utc)

    # each artist enters your life at some point; weights drift every year
    for i, a in enumerate(artists):
        a["debut"] = start + timedelta(days=int(rng.random() ** 1.6 * (end - start).days)) if i > 12 else start
        a["base"] = 1 / (1 + i) ** 0.75

    rows_by_file = {}
    day = start
    obsession = {}  # year -> (artist index, month span)
    while day < end:
        y = day.year
        if y not in obsession:
            obsession[y] = (rng.randrange(0, 40), rng.randint(1, 9))
        weekend = day.weekday() >= 5
        n_sessions = max(0, int(rng.gauss(2.6 if weekend else 2.0, 1.1)))
        if rng.random() < 0.06:
            n_sessions = 0
        for _ in range(n_sessions):
            hour = weighted([(h, w) for h, w in zip(range(24),
                             [3, 2, 1.2, .6, .3, .3, .8, 2.5, 4, 4, 3.5, 3.5, 4, 3.5, 3.5, 4, 5, 6, 7, 7, 6.5, 6, 5, 4])])
            t = day.replace(hour=hour, minute=rng.randrange(60), second=rng.randrange(60))
            # pool of artists available today, drifting weights
            pool = []
            ob_idx, ob_month = obsession[y]
            for i, a in enumerate(artists):
                if a["debut"] > t:
                    continue
                w = a["base"] * (0.4 + 1.2 * abs(math.sin(i * 1.7 + y * 0.9)))
                if i == ob_idx and abs(t.month - ob_month) <= 1:
                    w *= 25
                pool.append((a, w))
            if not pool:
                continue
            platform = weighted(PLATFORMS)
            shuffle = rng.random() < (0.55 if y < 2023 else 0.35)
            is_podcast = rng.random() < 0.08
            n_items = 1 if is_podcast else rng.randint(3, 22)
            artist = weighted(pool)
            album = rng.choice(artist["albums"])
            # where this session happened: trips abroad, plus rare one-session VPN blips
            where = "GB" if rng.random() < 0.006 else "US"
            if day.month == 7 and y in (2023, 2025) and 3 <= day.day <= 12:
                where = "JP"
            if y == 2025 and day.month == 7 and 13 <= day.day <= 16:
                where = "KR"
            if y == 2026 and day.month == 4 and 10 <= day.day <= 17:
                where = "FR"
            for k in range(n_items):
                rec = {
                    "ts": None, "platform": platform, "ms_played": 0, "conn_country": "US",
                    "ip_addr": "0.0.0.0",
                    "master_metadata_track_name": None, "master_metadata_album_artist_name": None,
                    "master_metadata_album_album_name": None, "spotify_track_uri": None,
                    "episode_name": None, "episode_show_name": None, "spotify_episode_uri": None,
                    "audiobook_title": None, "audiobook_uri": None, "audiobook_chapter_uri": None,
                    "audiobook_chapter_title": None,
                    "reason_start": "clickrow" if k == 0 else "trackdone",
                    "reason_end": "trackdone", "shuffle": shuffle, "skipped": False,
                    "offline": rng.random() < 0.04, "offline_timestamp": None,
                    "incognito_mode": rng.random() < 0.01,
                }
                rec["conn_country"] = where
                if is_podcast:
                    show, mins = rng.choice(PODCASTS)
                    dur = int(mins * 60_000 * rng.uniform(0.7, 1.3))
                    rec.update(episode_show_name=show, episode_name=f"Episode {rng.randint(1, 300)}",
                               spotify_episode_uri="spotify:episode:" + b62())
                    played = int(dur * rng.uniform(0.3, 1.0))
                else:
                    if rng.random() < 0.35:
                        artist = weighted(pool)
                        album = rng.choice(artist["albums"])
                    tr = rng.choices(album["tracks"], weights=([2.5, 1.8] + [1] * len(album["tracks"]))[:len(album["tracks"])])[0]  # the hits get more plays
                    rec.update(master_metadata_track_name=tr["title"],
                               master_metadata_album_artist_name=tr["artist"],
                               master_metadata_album_album_name=tr["album"],
                               spotify_track_uri=tr["uri"])
                    dur = tr["dur"]
                    r = rng.random()
                    if r < 0.03:
                        played = 0
                    elif r < 0.22:
                        played = rng.randint(1_000, 29_000)
                        rec["reason_end"] = "fwdbtn"
                        rec["skipped"] = True
                    elif r < 0.28:
                        played = rng.randint(30_000, dur)
                        rec["reason_end"] = "fwdbtn"
                        rec["skipped"] = True
                    else:
                        played = dur
                # older exports often leave `skipped` empty
                if y <= 2021 and rng.random() < 0.7:
                    rec["skipped"] = None
                t = t + timedelta(milliseconds=played + rng.randint(200, 4000))
                rec["ms_played"] = played
                rec["ts"] = t.strftime("%Y-%m-%dT%H:%M:%SZ")
                kind = "Audio"
                if is_podcast and y >= 2023 and rng.random() < 0.3:
                    kind = "Video"
                rows_by_file.setdefault((kind, t.year), []).append(rec)
            if rng.random() < 0.08:  # a gap long enough to split this into two sessions
                t += timedelta(minutes=rng.randint(40, 200))
        day += timedelta(days=1)

    EXT.mkdir(parents=True, exist_ok=True)
    ACC.mkdir(parents=True, exist_ok=True)
    total = 0
    for (kind, y), rows in sorted(rows_by_file.items()):
        rows.sort(key=lambda r: r["ts"])
        (EXT / f"Streaming_History_{kind}_{y}.json").write_text(json.dumps(rows), encoding="utf-8")
        total += len(rows)

    # ---- account data
    all_tracks = [t for a in artists for al in a["albums"] for t in al["tracks"]]
    liked = rng.sample(all_tracks, 260)
    (ACC / "YourLibrary.json").write_text(json.dumps({
        "tracks": [{"artist": t["artist"], "album": t["album"], "track": t["title"], "uri": t["uri"]} for t in liked],
        "albums": [{"artist": a["name"], "album": a["albums"][0]["name"], "uri": "spotify:album:" + b62()} for a in artists[:30]],
        "artists": [{"name": a["name"], "uri": "spotify:artist:" + b62()} for a in artists[:45]],
    }, ensure_ascii=False), encoding="utf-8")
    playlists = []
    for i in range(14):
        items = rng.sample(all_tracks, rng.randint(5, 60))
        playlists.append({
            "name": f"{rng.choice(TITLE_A)} {rng.choice(TITLE_B)} mix",
            "lastModifiedDate": (end - timedelta(days=rng.randint(1, 1400))).strftime("%Y-%m-%d"),
            "items": [{"track": {"trackName": t["title"], "artistName": t["artist"],
                                 "albumName": t["album"], "trackUri": t["uri"]}} for t in items],
            "numberOfFollowers": 0,
        })
    (ACC / "Playlist1.json").write_text(json.dumps({"playlists": playlists}, ensure_ascii=False), encoding="utf-8")
    searches = []
    for _ in range(400):
        a = rng.choice(artists[:60])
        q = a["name"].lower()[: rng.randint(3, len(a["name"]))]
        searches.append({"platform": "IPHONE", "searchTime": "2025-01-01T00:00:00.000Z[UTC]",
                         "searchQuery": q, "searchInteractionURIs": ["x"] if rng.random() < 0.6 else []})
    (ACC / "SearchQueries.json").write_text(json.dumps(searches, ensure_ascii=False), encoding="utf-8")
    (ACC / "TasteProfile.json").write_text(json.dumps({"tasteProfile": {"musicalIdentity":
        "You drift between **late-night indie** and bright, hook-heavy pop. You go deep on a "
        "few artists at a time, then move on — your phases are *short and intense*."}}), encoding="utf-8")
    (ACC / "Wrapped2025.json").write_text(json.dumps({
        "yearlyMetrics": {"totalMsListened": 41_000 * 60_000},
        "topArtists": {"numUniqueArtists": 312}, "topGenres": {"totalNumGenres": 48}}), encoding="utf-8")
    (ACC / "Inferences.json").write_text(json.dumps({"inferences": [
        "1P_Custom_Night_Listeners", "3P_Indie_Fans", "1P_Podcast_Science", "Advertiser-Restricted_X",
        "1P_Commuters"]}), encoding="utf-8")

    # ---- placeholder covers + one preview, wired through a fixture artwork map
    write_placeholder_media()
    print(f"fixture: {total:,} plays across {len(rows_by_file)} files, {len(artists)} artists")


PREVIEW_KEYS = [(60, 96), (57, 84), (62, 104)]  # (root note, bpm) of each stand-in preview


def write_placeholder_media():
    """Placeholder covers are generated later, from the built catalog
    (tools/fixture_art.py), so they line up with the real art keys. Here we
    only write a few short, soft chord loops used as stand-in 30 s previews."""
    import numpy as np
    media = FIX / "media"
    media.mkdir(parents=True, exist_ok=True)
    rate, secs = 22050, 20
    hz = lambda m: 440 * 2 ** ((m - 69) / 12)
    for n, (root, bpm) in enumerate(PREVIEW_KEYS, 1):
        t = np.arange(rate * secs) / rate
        out = np.zeros_like(t)
        beat = 60 / bpm
        prog = [[0, 4, 7, 11], [7, 11, 14, 17], [9, 12, 16, 19], [5, 9, 12, 16]]  # Imaj7 V vi IV
        for k, start in enumerate(np.arange(0, secs, beat * 4)):
            chord = prog[k % 4]
            for hit in (0, 1.5, 2, 3):              # a lazy keys rhythm
                t0 = start + hit * beat
                if t0 >= secs:
                    break
                seg = t >= t0
                dt = t[seg] - t0
                env = np.exp(-dt * 2.2) * np.minimum(1, dt * 200)
                for m in chord:
                    f = hz(root + m)
                    out[seg] += env * (np.sin(2 * np.pi * f * dt) + 0.3 * np.sin(4 * np.pi * f * dt)) * 0.06
            seg = t >= start                          # soft bass, one note a bar
            dt = t[seg] - start
            out[seg] += np.exp(-dt * 1.2) * np.minimum(1, dt * 60) * np.sin(2 * np.pi * hz(root - 24 + chord[0]) * dt) * 0.18
        out *= np.minimum(1, np.minimum(t, secs - t) / 0.8)  # fade in and out
        out = (out / max(1e-9, np.abs(out).max()) * 0.6 * 32767).astype("<i2")
        with wave.open(str(media / f"preview{n}.wav"), "w") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(out.tobytes())


if __name__ == "__main__":
    main()
