"""
Rewrapped — stats pipeline.

Reads a Spotify data export (extended streaming history + account data),
cleans it, and writes:

  <out>/stats.json    everything the dashboard and story show
  <out>/catalog.json  every track / album / artist those stats mention,
                      with the IDs fetch_artwork.py needs

Usage:
  python build.py                                   # data/raw -> output
  python build.py --raw fixtures/raw --out fixtures/output --config none

config.json (optional) may set "timezone" (e.g. "Europe/London") and
"home_country" ("GB"); without them both are worked out from the data.

Counting rules (kept in one place so the numbers are explainable):
  * A "play" is a music stream of 30 s or more — the same rule Spotify's
    Wrapped uses. Shorter streams still add their minutes.
  * A track is a (title, artist) pair, so two different songs called
    "Home" stay separate, while a single and its album version (two URIs)
    count as one song. Albums are (album title, album artist).
  * Spotify's `ts` is when a stream ENDED. Start time = ts - ms_played,
    and every hour/day/session uses the start time, in local time.
  * A skip is `skipped == true` or the stream ending on the next button
    (older exports often leave `skipped` empty).
"""

import argparse
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent
CONFIG = ROOT / "config.json"

REAL_MS = 30_000            # a "play" is >= 30 s
SESSION_GAP_MIN = 30        # silence that ends a listening session
DORMANT_DAYS = 730          # a "comeback" was silent for 2+ years
TOP_N = 50
RARITY_POOL = 60            # songs per period checked for popularity

# Spotify's export stores UTC. Local time follows the country you
# streamed from (country_zone); your home country uses your own zone:
# config.json "timezone", or a guess from when you sleep (guess_home_zone).
# Every country gets its zone from tzdata's zone.tab; countries spanning
# several zones use the pick below (their most populous zone). This table
# also stands in if tzdata is unavailable.
COUNTRY_TZ = {
    "US": "America/New_York", "CA": "America/Toronto", "AU": "Australia/Sydney",
    "RU": "Europe/Moscow", "BR": "America/Sao_Paulo", "MX": "America/Mexico_City",
    "ID": "Asia/Jakarta", "KZ": "Asia/Almaty", "CN": "Asia/Shanghai", "AR": "America/Argentina/Buenos_Aires",
    "CL": "America/Santiago", "ES": "Europe/Madrid", "PT": "Europe/Lisbon", "DE": "Europe/Berlin",
    "UA": "Europe/Kyiv", "UZ": "Asia/Tashkent", "CD": "Africa/Kinshasa", "EC": "America/Guayaquil",
    "GL": "America/Nuuk", "MN": "Asia/Ulaanbaatar", "MY": "Asia/Kuala_Lumpur", "NZ": "Pacific/Auckland",
    "CY": "Asia/Nicosia", "PS": "Asia/Hebron", "PG": "Pacific/Port_Moresby", "PF": "Pacific/Tahiti",
    "FM": "Pacific/Pohnpei", "KI": "Pacific/Tarawa", "MH": "Pacific/Majuro", "UM": "Pacific/Wake",
    "AQ": "Antarctica/McMurdo", "XK": "Europe/Belgrade",
    # single-zone countries (only used when tzdata's zone.tab can't be read)
    "JP": "Asia/Tokyo", "KR": "Asia/Seoul", "TW": "Asia/Taipei", "HK": "Asia/Hong_Kong",
    "SG": "Asia/Singapore", "TH": "Asia/Bangkok", "VN": "Asia/Ho_Chi_Minh", "PH": "Asia/Manila",
    "IN": "Asia/Kolkata", "AE": "Asia/Dubai", "SA": "Asia/Riyadh", "GB": "Europe/London",
    "IE": "Europe/Dublin", "FR": "Europe/Paris", "IT": "Europe/Rome", "NL": "Europe/Amsterdam",
    "CH": "Europe/Zurich", "AT": "Europe/Vienna", "SE": "Europe/Stockholm", "NO": "Europe/Oslo",
    "DK": "Europe/Copenhagen", "FI": "Europe/Helsinki", "PL": "Europe/Warsaw", "GR": "Europe/Athens",
    "TR": "Europe/Istanbul", "IS": "Atlantic/Reykjavik", "CO": "America/Bogota", "PE": "America/Lima",
    "ZA": "Africa/Johannesburg", "EG": "Africa/Cairo", "IL": "Asia/Jerusalem",
}
# time zone guess: the middle of your quietest 6 hours is ~4 am local for most
# people. Another zone must fit that clearly better (by 1.5 h) than the
# country's usual zone, so late sleepers aren't moved one zone west.
BIG_ZONES = [
    "America/Chicago", "America/Los_Angeles", "America/Denver", "America/Phoenix",
    "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/Regina",
    "Australia/Melbourne", "Australia/Brisbane", "Australia/Perth", "Australia/Adelaide",
    "Asia/Yekaterinburg", "Asia/Novosibirsk", "Asia/Krasnoyarsk", "Asia/Vladivostok", "Europe/Samara",
    "America/Manaus", "America/Tijuana", "America/Monterrey", "America/Cancun", "Asia/Makassar",
]
QUIET_HOURS = 6
SLEEP_CENTER = 4.0
GUESS_MARGIN_H = 1.5

COLS = [
    "ts", "platform", "ms_played", "conn_country",
    "master_metadata_track_name", "master_metadata_album_artist_name",
    "master_metadata_album_album_name", "spotify_track_uri",
    "episode_name", "episode_show_name", "spotify_episode_uri",
    "audiobook_title", "audiobook_uri",
    "reason_start", "reason_end", "shuffle", "skipped", "offline", "incognito_mode",
]


# ---------------------------------------------------------------- keys

def norm(s) -> str:
    """Grouping key: Unicode-normalized, case-folded, whitespace collapsed.
    Parentheticals are kept on purpose: "Song (Remix)" is a different song."""
    if s is None or (isinstance(s, float) and pd.isna(s)):
        return ""
    s = unicodedata.normalize("NFKC", str(s)).casefold()
    return " ".join(s.split())


def track_key(title, artist) -> str:
    return f"t:{norm(title)}|{norm(artist)}"


def album_key(album, artist) -> str:
    return f"al:{norm(album)}|{norm(artist)}"


def artist_key(artist) -> str:
    return f"ar:{norm(artist)}"


def platform_family(p) -> str:
    p = norm(p)
    if not p:
        return "Other"
    if p.startswith("ios") or "iphone" in p or "ipad" in p:
        return "iPhone / iPad"
    if "android" in p:
        return "Android"
    if p.startswith("web_player") or p.startswith("web player") or "webplayer" in p:
        return "Web player"
    if "windows" in p:
        return "Windows"
    if "os x" in p or "macos" in p or p.startswith("mac"):
        return "Mac"
    if "cast" in p or "chromecast" in p or "tv" in p.split("_") or "smart_tv" in p:
        return "TV & cast"
    if "sonos" in p or "partner" in p or "speaker" in p or "alexa" in p or "echo" in p:
        return "Speakers"
    if "playstation" in p or "xbox" in p or "ps4" in p or "ps5" in p:
        return "Console"
    if "car" in p or "auto" in p:
        return "Car"
    if "watch" in p or "wear" in p:
        return "Watch"
    return "Other"


# ---------------------------------------------------------------- time zones

_ZONE_TAB = None


def zone_tab() -> dict:
    """{country: [(zone, [lat, lon]), ...]} from tzdata's zone.tab, in file order."""
    global _ZONE_TAB
    if _ZONE_TAB is not None:
        return _ZONE_TAB
    _ZONE_TAB = {}
    try:
        from importlib.resources import files
        tab = files("tzdata").joinpath("zoneinfo/zone.tab").read_text(encoding="utf-8")
    except Exception:
        return _ZONE_TAB

    def coord(s):  # ±DDMM[SS] / ±DDDMM[SS]
        sign = -1 if s[0] == "-" else 1
        s = s[1:]
        d = 2 if len(s) in (4, 6) else 3
        deg, mins, secs = int(s[:d]), int(s[d:d + 2]), int(s[d + 2:] or 0)
        return sign * (deg + mins / 60 + secs / 3600)

    for line in tab.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        cc, xy, zone = parts[0], parts[1], parts[2]
        cut = max(xy.rfind("+"), xy.rfind("-"))
        try:
            pos = [round(coord(xy[:cut]), 2), round(coord(xy[cut:]), 2)]
        except ValueError:
            continue
        _ZONE_TAB.setdefault(cc, []).append((zone, pos))
    return _ZONE_TAB


def valid_zone(z) -> bool:
    try:
        from zoneinfo import ZoneInfo
        ZoneInfo(str(z))
        return True
    except Exception:
        return False


def country_zone(cc) -> str | None:
    """The time zone to use for streams from country `cc` (None if unknown)."""
    cc = str(cc or "").upper()
    names = [z for z, _ in zone_tab().get(cc, [])]
    pick = COUNTRY_TZ.get(cc)
    if names:
        return pick if pick in names else names[0]
    return pick


def country_zones(cc, ref_year: int) -> list:
    """One zone per distinct UTC offset (winter, summer) in country `cc`,
    the usual pick first, then big cities (they win ties with zones that share
    their offset part of the year, like Los Angeles and Phoenix in summer)."""
    from zoneinfo import ZoneInfo
    pick = country_zone(cc)
    names = [z for z, _ in zone_tab().get(str(cc or "").upper(), [])]
    big = [z for z in BIG_ZONES if z in names]
    order = ([pick] if pick else []) + big + [z for z in names if z != pick and z not in big]
    seen, out = set(), []
    for z in order:
        try:
            zi = ZoneInfo(z)
        except Exception:
            continue
        sig = tuple(datetime(ref_year, m, 15, 12, tzinfo=timezone.utc).astimezone(zi).utcoffset() for m in (1, 7))
        if sig not in seen:
            seen.add(sig)
            out.append(z)
    return out


def guess_home_zone(start_utc: pd.Series, weight: pd.Series, country, ref_year: int) -> str:
    """Your home zone, when config.json doesn't say. One-zone countries are
    easy; for countries with several UTC offsets (US, Canada, Australia,
    Russia...) find your quietest 6 hours of the day and pick the zone where
    they're centered nearest 4 am. The country's usual zone wins unless
    another one fits clearly better."""
    default = country_zone(country) or "UTC"
    cands = country_zones(country, ref_year) if country else []
    if len(cands) < 2 or start_utc.empty or float(weight.sum()) <= 0:
        return default
    w = weight.to_numpy(dtype=float)
    win = QUIET_HOURS * 4  # quarter-hour bins

    def miss(z):  # hours between the middle of your quiet hours and 4 am, in zone z
        t = start_utc.dt.tz_convert(z)
        q = ((t.dt.hour * 4 + t.dt.minute // 15) % 96).to_numpy()
        bins = np.bincount(q, weights=w, minlength=96)
        sums = np.convolve(np.concatenate([bins, bins[:win - 1]]), np.ones(win), "valid")[:96]
        quiet = np.flatnonzero(sums <= sums.min() + 1e-9)  # windows tied for quietest
        ang = (quiet + win / 2) / 96 * 2 * np.pi            # their centers, averaged on the clock
        center = (np.arctan2(np.sin(ang).mean(), np.cos(ang).mean()) / (2 * np.pi) * 24) % 24
        d = abs(center - SLEEP_CENTER)
        return min(d, 24 - d)

    score = {z: miss(z) for z in cands}
    best = min(cands, key=lambda z: score[z])  # ties keep the earlier (usual) zone
    if score[cands[0]] - score[best] < GUESS_MARGIN_H:
        best = cands[0]
    return best


# ---------------------------------------------------------------- ingest

def load_history(raw: Path, home_tz: str | None = None, home_country: str | None = None) -> pd.DataFrame:
    """All streams, cleaned, with local times. Without `home_tz` the home
    zone is guessed (df.attrs["tz_source"] == "guessed"); without
    `home_country` it's the country you streamed from most."""
    raw = Path(raw)
    files = sorted(raw.glob("**/Streaming_History_*.json")) if raw.exists() else []
    files = [f for f in files if "_Audio_" in f.name or "_Video_" in f.name]
    if not files:
        raise FileNotFoundError(
            f"No listening history found in {raw}. Rewrapped needs the files named "
            "Streaming_History_Audio_*.json from Spotify's \"Extended streaming history\" export "
            "(my_spotify_data.zip). Unzip it there, or import the zip from the app.")
    frames = []
    for path in files:
        df = pd.read_json(path, encoding="utf-8", dtype=False)
        for c in COLS:
            if c not in df.columns:
                df[c] = None
        df = df[COLS].copy()
        df["is_video_file"] = "_Video_" in path.name
        frames.append(df)
    df = pd.concat(frames, ignore_index=True)
    df = df.drop_duplicates(subset=["ts", "ms_played", "spotify_track_uri", "spotify_episode_uri"])
    df["ms_played"] = pd.to_numeric(df["ms_played"], errors="coerce").fillna(0).clip(lower=0).astype("int64")

    has_track = df["spotify_track_uri"].notna() & df["master_metadata_track_name"].notna()
    df["content"] = "other"
    df.loc[df["audiobook_uri"].notna(), "content"] = "audiobook"
    df.loc[df["spotify_episode_uri"].notna(), "content"] = "podcast"
    df.loc[has_track, "content"] = "music"
    df.loc[df["is_video_file"] & ~has_track, "content"] = "video"

    # time: ts is the END of the stream
    df["end_utc"] = pd.to_datetime(df["ts"], utc=True, format="ISO8601")
    df["start_utc"] = df["end_utc"] - pd.to_timedelta(df["ms_played"], unit="ms")
    df["conn_country"] = df["conn_country"].fillna("").astype(str).str.upper()
    known = df["conn_country"].str.fullmatch(r"[A-Z]{2}") & df["conn_country"].ne("ZZ")
    if home_country:
        home_country = str(home_country).upper()
    else:
        home_country = df.loc[known, "conn_country"].mode().iloc[0] if known.any() else ""
    tz_source = "config"
    if not home_tz:
        mine = df[df["conn_country"] == home_country] if home_country else df
        if mine.empty:
            mine = df
        home_tz = guess_home_zone(mine["start_utc"], mine["ms_played"], home_country,
                                  int(df["end_utc"].max().year))
        tz_source = "guessed"

    # local wall-clock time, per country: home uses your zone, other countries
    # their own, and unknown codes fall back to home
    zones = {c: home_tz if c == home_country else (country_zone(c) or home_tz)
             for c in df["conn_country"].unique()}
    local = pd.Series(index=df.index, dtype="object")
    tz_for = df["conn_country"].map(zones)
    for tz, idx in df.groupby(tz_for).groups.items():
        local.loc[idx] = df.loc[idx, "start_utc"].dt.tz_convert(tz).dt.tz_localize(None)
    df["start_local"] = pd.to_datetime(local)
    df["date"] = df["start_local"].dt.normalize()
    df["year"] = df["start_local"].dt.year
    df["month"] = df["start_local"].dt.month
    df["hour"] = df["start_local"].dt.hour
    df["weekday"] = df["start_local"].dt.day_of_week  # Mon = 0

    # identities
    df["track_name"] = df["master_metadata_track_name"]
    df["artist_name"] = df["master_metadata_album_artist_name"]
    df["album_name"] = df["master_metadata_album_album_name"]
    music = df["content"] == "music"
    df["tkey"] = None
    df["arkey"] = None
    df["alkey"] = None
    df.loc[music, "tkey"] = [track_key(t, a) for t, a in zip(df.loc[music, "track_name"], df.loc[music, "artist_name"])]
    df.loc[music, "arkey"] = [artist_key(a) for a in df.loc[music, "artist_name"]]
    df.loc[music, "alkey"] = [album_key(al, a) if norm(al) else None
                              for al, a in zip(df.loc[music, "album_name"], df.loc[music, "artist_name"])]

    df["real"] = df["ms_played"] >= REAL_MS
    df["skip"] = (df["skipped"] == True) | (df["reason_end"] == "fwdbtn")  # noqa: E712
    df["shuffle"] = df["shuffle"] == True  # noqa: E712
    df["offline"] = df["offline"] == True  # noqa: E712
    df["incognito_mode"] = df["incognito_mode"] == True  # noqa: E712
    df["min"] = df["ms_played"] / 60000
    df["device"] = df["platform"].map(platform_family)

    df = df.sort_values("start_utc").reset_index(drop=True)
    df.attrs["home_country"] = home_country
    df.attrs["home_tz"] = home_tz
    df.attrs["tz_source"] = tz_source
    return df


# ---------------------------------------------------------------- catalog

class Catalog:
    """Every item the stats mention, with display names and lookup IDs."""

    def __init__(self, music: pd.DataFrame):
        self.items = {}
        m = music
        # most-played display forms and URIs per key (vectorized once)
        self._t_name = m.groupby("tkey")["track_name"].agg(lambda s: s.mode().iloc[0])
        self._t_artist = m.groupby("tkey")["artist_name"].agg(lambda s: s.mode().iloc[0])
        self._t_album = m.groupby("tkey")["album_name"].agg(lambda s: s.dropna().mode().iloc[0] if s.notna().any() else "")
        self._t_uri = m.groupby("tkey")["spotify_track_uri"].agg(lambda s: s.mode().iloc[0])
        self._t_uris = m.groupby("tkey")["spotify_track_uri"].agg(lambda s: list(s.value_counts().index[:3]))
        self._ar_name = m.groupby("arkey")["artist_name"].agg(lambda s: s.mode().iloc[0])
        al = m[m["alkey"].notna()]
        self._al_name = al.groupby("alkey")["album_name"].agg(lambda s: s.mode().iloc[0])
        self._al_artist = al.groupby("alkey")["artist_name"].agg(lambda s: s.mode().iloc[0])
        self._al_uri = al.groupby("alkey")["spotify_track_uri"].agg(lambda s: s.mode().iloc[0])
        self._al_track = al.groupby("alkey")["track_name"].agg(lambda s: s.mode().iloc[0])
        # artist -> their most played tracks (to disambiguate same-name artists)
        top_t = m[m["real"]].groupby(["arkey", "tkey"]).size().sort_values(ascending=False)
        self._ar_tracks = {}
        for (ak, tk), _ in top_t.items():
            lst = self._ar_tracks.setdefault(ak, [])
            if len(lst) < 3:
                lst.append(tk)

    def track(self, k, register=True):
        """Display fields for a track; register=False skips adding it to the
        catalog (no artwork lookup), to keep catalog.json small."""
        if register and k not in self.items:
            self.items[k] = {"kind": "track", "name": self._t_name[k], "artist": self._t_artist[k],
                             "album": self._t_album[k], "uri": self._t_uri[k], "uris": self._t_uris[k],
                             "album_key": album_key(self._t_album[k], self._t_artist[k]) if self._t_album[k] else None}
        return {"key": k, "name": self._t_name[k], "artist": self._t_artist[k], "album": self._t_album[k]}

    def artist(self, k):
        if k not in self.items:
            tracks = [{"name": self._t_name[t], "uri": self._t_uri[t]} for t in self._ar_tracks.get(k, [])]
            self.items[k] = {"kind": "artist", "name": self._ar_name[k], "tracks": tracks}
        return {"key": k, "name": self._ar_name[k]}

    def album(self, k):
        if k not in self.items:
            self.items[k] = {"kind": "album", "name": self._al_name[k], "artist": self._al_artist[k],
                             "uri": self._al_uri[k], "track": self._al_track[k]}
        return {"key": k, "name": self._al_name[k], "artist": self._al_artist[k]}

    def mark_preview(self, k):
        if k in self.items:
            self.items[k]["preview"] = True

    def mark_pop(self, k):  # look up how popular this song is (rarity scene)
        if k in self.items:
            self.items[k]["pop"] = True


# ---------------------------------------------------------------- helpers

def r1(x):
    return round(float(x), 1)


def pct(a, b):
    return round(100 * float(a) / float(b), 1) if b else 0.0


def iso(d):
    return pd.Timestamp(d).strftime("%Y-%m-%d") if d is not None and not pd.isna(d) else None


def rank(g, by):
    """Order a plays/minutes table. "top" blends the two: plays x minutes (the
    geometric mean, squared), so a song ranks high only if you play it often
    AND listen through it. Skipping at 31 s still counts as a play, but adds
    almost no minutes; a long song played now and then can't win on minutes alone."""
    if by == "top":
        g = g.assign(score=g["plays"] * g["minutes"])
        return g.sort_values(["score", "plays"], ascending=False)
    return g.sort_values([by, "minutes" if by == "plays" else "plays"], ascending=False)


def top_tracks(music, cat, n=TOP_N, by="top"):
    g = music.groupby("tkey").agg(minutes=("min", "sum"), plays=("real", "sum"))
    g = rank(g[(g["plays"] > 0) | (g["minutes"] > 0)], by).head(n)
    return [{**cat.track(k), "minutes": r1(r.minutes), "plays": int(r.plays)} for k, r in g.iterrows()]


def top_artists(music, cat, n=TOP_N, by="top"):
    g = rank(music.groupby("arkey").agg(minutes=("min", "sum"), plays=("real", "sum")), by).head(n)
    total = music["min"].sum()
    out = []
    for k, r in g.iterrows():
        out.append({**cat.artist(k), "minutes": r1(r.minutes), "plays": int(r.plays),
                    "share": pct(r.minutes, total)})
    return out


def top_albums(music, cat, n=25):
    m = music[music["alkey"].notna()]
    if m.empty:
        return []
    g = m.groupby("alkey").agg(minutes=("min", "sum"), plays=("real", "sum")).sort_values(
        "minutes", ascending=False).head(n)
    out = []
    for k, r in g.iterrows():
        sub = m[m["alkey"] == k]
        # runtime estimate: each track's longest stream (a full listen, usually),
        # only for tracks you actually played (>= 30 s) — capped at 15 min.
        # It only covers the tracks you played, so full_listens overstates a
        # one-song album; the frontend prefers the real runtime (artwork.json)
        # and trusts full_listens only when tracks_played >= 3.
        longest = sub[sub["real"]].groupby("tkey")["ms_played"].max().clip(upper=900_000)
        runtime = longest.sum() / 60000
        songs = sub[sub["real"]].groupby("tkey").size().sort_values(ascending=False).head(4)
        out.append({**cat.album(k), "minutes": r1(r.minutes), "plays": int(r.plays),
                    "tracks_played": int(len(longest)),  # distinct tracks with a real (>= 30 s) play
                    "songs": [cat.track(t) for t in songs.index] if len(out) < 5 else [],
                    "runtime_est": r1(runtime),
                    "full_listens": round(r.minutes / runtime, 1) if runtime else 0})
    return out


def sessions(df):
    """Sessions split on SESSION_GAP_MIN of silence between one stream's end
    and the next stream's start."""
    d = df[df["ms_played"] > 0][["start_utc", "end_utc", "start_local", "min", "real"]]
    if d.empty:
        return None
    prev_end = d["end_utc"].cummax().shift()
    gap = (d["start_utc"] - prev_end).dt.total_seconds() / 60
    sid = (gap.isna() | (gap > SESSION_GAP_MIN)).cumsum()
    g = d.groupby(sid).agg(start=("start_utc", "min"), end=("end_utc", "max"),
                           local=("start_local", "min"), minutes=("min", "sum"), streams=("real", "size"))
    g["span"] = (g["end"] - g["start"]).dt.total_seconds() / 60
    real = g[g["minutes"] >= 1]
    if real.empty:
        return None
    lon = real.loc[real["span"].idxmax()]
    return {
        "count": int(len(real)),
        "avg_minutes": r1(real["span"].mean()),
        "median_minutes": r1(real["span"].median()),
        "longest": {"minutes": r1(lon["span"]), "date": iso(lon["local"]),
                    "start_hour": int(pd.Timestamp(lon["local"]).hour), "streams": int(lon["streams"])},
    }


# ---------------------------------------------------------------- travel
TRIP_MIN_DAYS = 2       # a stay abroad needs listening on 2+ separate days...
TRIP_MIN_SESSIONS = 3   # ...across 3+ sessions; shorter blips look like a VPN
TRIP_MERGE_GAP = 4      # stays in one country this close together are one stay


def places_table(codes, home, home_tz):
    """Map position for each country: its main timezone city from tzdata's
    zone.tab (your home zone for your home country), same zones as local time."""
    tab = zone_tab()
    out = {}
    for c in codes:
        here = dict(tab.get(c, []))
        if not here:
            continue
        for zone in (home_tz if c == home else None, country_zone(c)):
            if zone in here:
                out[c] = here[zone]
                break
        else:
            out[c] = next(iter(here.values()))
    return out


def travel(df, home, cat):
    """Where you were, day by day, from the country each stream came from.

    Each listening day gets the country with the most minutes. Runs of days
    abroad become stays only if they span TRIP_MIN_DAYS days and
    TRIP_MIN_SESSIONS sessions; anything shorter is counted as a blip (a VPN,
    a layover) and ignored. Flights connect consecutive places, home included.
    """
    d = df[(df["ms_played"] > 0) & df["conn_country"].str.fullmatch(r"[A-Z]{2}")]
    if d.empty or not home:
        return {"home": home, "stays": [], "flights": [], "blips": 0}
    prev_end = d["end_utc"].cummax().shift()
    gap = (d["start_utc"] - prev_end).dt.total_seconds() / 60
    d = d.assign(session=(gap.isna() | (gap > SESSION_GAP_MIN)).cumsum())
    day = (d.groupby(["date", "conn_country"])["min"].sum().reset_index()
             .sort_values(["date", "min"], ascending=[True, False]).drop_duplicates("date"))
    day = day.set_index("date")["conn_country"]

    runs = []  # [country, first_day, last_day, days]
    for date, c in day.items():
        if runs and runs[-1][0] == c:
            runs[-1][2] = date
            runs[-1][3] += 1
        else:
            runs.append([c, date, date, 1])

    def sessions_in(c, a, b):
        sub = d[(d["conn_country"] == c) & (d["date"] >= a) & (d["date"] <= b)]
        return sub["session"].nunique()

    stays, blips = [], 0
    for c, a, b, n in runs:
        if c == home:
            continue
        if n >= TRIP_MIN_DAYS and sessions_in(c, a, b) >= TRIP_MIN_SESSIONS:
            if stays and stays[-1]["country"] == c and (a - stays[-1]["_end"]).days <= TRIP_MERGE_GAP:
                stays[-1]["_end"] = b
            else:
                stays.append({"country": c, "_start": a, "_end": b})
        else:
            blips += 1

    music = d[(d["content"] == "music") & d["real"]]
    out_stays, flights, here = [], [], home
    for i, s in enumerate(stays):
        a, b = s["_start"], s["_end"]
        mine = d[(d["date"] >= a) & (d["date"] <= b) & (d["conn_country"] == s["country"])]
        m = music[(music["date"] >= a) & (music["date"] <= b) & (music["conn_country"] == s["country"])]
        top = None
        if not m.empty:
            tk = m.groupby("tkey").size().idxmax()
            top = {**cat.track(tk), "plays": int((m["tkey"] == tk).sum())}
        # leaving: the first day here after the previous place
        if here != s["country"]:
            flights.append({"from": here, "to": s["country"], "date": iso(a)})
        out_stays.append({
            "country": s["country"], "start": iso(a), "end": iso(b),
            "days": int((b - a).days) + 1, "days_listened": int(mine["date"].nunique()),
            "minutes": r1(mine["min"].sum()), "top_track": top,
        })
        here = s["country"]
        # back home if you listened from home before the next stay began
        home_days = day[(day.index > b) & (day == home)]
        if i + 1 < len(stays):
            home_days = home_days[home_days.index < stays[i + 1]["_start"]]
        if not home_days.empty:
            flights.append({"from": here, "to": home, "date": iso(home_days.index[0])})
            here = home
    return {"home": home, "stays": out_stays, "flights": flights, "blips": blips}


def travel_for_year(t, y):
    """The stays and flights that touch one calendar year."""
    ys, ye = f"{y}-01-01", f"{y}-12-31"
    return {
        "home": t["home"],
        "stays": [s for s in t["stays"] if s["start"] <= ye and s["end"] >= ys],
        "flights": [f for f in t["flights"] if ys <= f["date"] <= ye],
        "blips": None,
    }


def streak(df):
    days = sorted(df.loc[df["real"], "date"].unique())
    if not days:
        return {"days": 0}
    best, cur, best_end, start = 1, 1, days[0], days[0]
    best_start = days[0]
    for a, b in zip(days, days[1:]):
        if (pd.Timestamp(b) - pd.Timestamp(a)).days == 1:
            cur += 1
        else:
            cur, start = 1, b
        if cur > best:
            best, best_end, best_start = cur, b, start
    return {"days": int(best), "start": iso(best_start), "end": iso(best_end)}


ARTIST_STREAK_MIN = 3   # days in a row before a one-artist streak is worth telling
SKIP_MAGNET_MIN = 5     # skips AND real plays a "skip magnet" needs


def artist_streak(mr, cat):
    """Longest run of consecutive days with a real play of one artist."""
    if mr.empty:
        return None
    d = mr[["arkey", "date"]].drop_duplicates().sort_values(["arkey", "date"])
    new_run = (d["arkey"] != d["arkey"].shift()) | (d["date"].diff().dt.days != 1)
    d = d.assign(run=new_run.cumsum())
    runs = d.groupby("run").agg(arkey=("arkey", "first"), start=("date", "min"),
                                end=("date", "max"), days=("date", "size"))
    runs = runs.sort_values(["days", "start"], ascending=[False, True])
    top = runs.iloc[0]
    if top["days"] < ARTIST_STREAK_MIN:
        return None
    sub = mr[(mr["arkey"] == top["arkey"]) & (mr["date"] >= top["start"]) & (mr["date"] <= top["end"])]
    tk = sub.groupby("tkey").size().sort_values(ascending=False).index[0]
    return {**cat.artist(top["arkey"]), "days": int(top["days"]), "start": iso(top["start"]),
            "end": iso(top["end"]), "plays": int(len(sub)), "top_track": cat.track(tk)}


def skip_magnet(music, cat):
    """The song you keep playing AND keep skipping."""
    if music.empty:
        return None
    g = music.groupby("tkey").agg(skips=("skip", "sum"), plays=("real", "sum"))
    g = g[(g["skips"] >= SKIP_MAGNET_MIN) & (g["plays"] >= SKIP_MAGNET_MIN)]
    if g.empty:
        return None
    k, r = next(g.sort_values(["skips", "plays"], ascending=[False, True]).iterrows())
    return {**cat.track(k), "skips": int(r.skips), "plays": int(r.plays)}


def biggest_day(df, music, cat):
    if df.empty:
        return None
    g = df.groupby("date")["min"].sum()
    day = g.idxmax()
    dm = music[(music["date"] == day)]
    top = None
    if not dm.empty:
        tk = dm.groupby("tkey")["min"].sum().idxmax()
        top = {**cat.track(tk), "plays": int(dm.loc[dm["tkey"] == tk, "real"].sum())}
    return {"date": iso(day), "minutes": r1(g.max()), "top_track": top,
            "tracks": int(dm["tkey"].nunique()) if not dm.empty else 0,
            "avg_day_minutes": r1(g.mean())}


def monthly(music, cat):
    out = []
    for m in range(1, 13):
        sub = music[music["month"] == m]
        if sub.empty:
            out.append(None)
            continue
        tk = sub.groupby("tkey")["min"].sum().idxmax()
        ag = sub.groupby("arkey")["min"].sum()
        ak = ag.idxmax()
        out.append({"month": m, "minutes": r1(sub["min"].sum()),
                    "top_track": {**cat.track(tk), "minutes": r1(sub.loc[sub["tkey"] == tk, "min"].sum())},
                    "top_artist": {**cat.artist(ak), "minutes": r1(ag.max()),
                                   "share": pct(ag.max(), sub["min"].sum())}})
    return out


def phases(months, music=None, cat=None):
    """Runs of consecutive months led by the same artist. The most notable
    runs (longest, then most dominant) are your year's 'phases'."""
    runs, cur = [], None
    for m in months:
        if m is None:
            cur = None
            continue
        ak = m["top_artist"]["key"]
        if cur and cur["artist"]["key"] == ak and cur["end"] == m["month"] - 1:
            cur["end"] = m["month"]
            cur["minutes"] += m["top_artist"]["minutes"]
            cur["shares"].append(m["top_artist"]["share"])
        else:
            cur = {"artist": {k: m["top_artist"][k] for k in ("key", "name")}, "start": m["month"],
                   "end": m["month"], "minutes": m["top_artist"]["minutes"], "shares": [m["top_artist"]["share"]],
                   "track": m["top_track"]}
            runs.append(cur)
    for r in runs:
        r["share"] = r1(sum(r.pop("shares")) / (r["end"] - r["start"] + 1))
        r["minutes"] = r1(r["minutes"])
    # a one-month blip only counts if that artist really dominated the month
    notable = [r for r in runs if r["end"] > r["start"] or r["share"] >= 20] or runs
    ranked = sorted(notable, key=lambda r: (-(r["end"] - r["start"] + 1), -r["share"]))[:4]
    if music is not None and cat is not None:
        for r in ranked:
            sub = music[(music["month"] >= r["start"]) & (music["month"] <= r["end"])
                        & (music["arkey"] == r["artist"]["key"])]
            if not sub.empty:
                tk = sub.groupby("tkey")["min"].sum().idxmax()
                r["track"] = {**cat.track(tk), "minutes": r1(sub.loc[sub["tkey"] == tk, "min"].sum())}
    return sorted(ranked, key=lambda r: r["start"])


def dormant_returns(music_all, year, cat):
    m = music_all[music_all["real"]]
    before = m[m["year"] < year]
    if before.empty:
        return {"count": 0, "tracks": []}
    last = before.groupby("tkey")["start_utc"].max()
    cur = m[m["year"] == year]
    first_now = cur.groupby("tkey")["start_utc"].min()
    plays_now = cur.groupby("tkey").size()
    both = first_now.index.intersection(last.index)
    gap = (first_now[both] - last[both]).dt.days
    back = gap[gap >= DORMANT_DAYS]
    rows = [{**cat.track(k), "gap_years": round(int(d) / 365.25, 1), "plays": int(plays_now[k]),
             "last_before": iso(last[k])} for k, d in back.items()]
    rows.sort(key=lambda r: (-r["plays"], -r["gap_years"]))
    return {"count": len(rows), "tracks": rows[:10]}


def rotation(music_all, year, cat):
    """Artists entering / leaving your top 50 vs the previous year."""
    prev = music_all[music_all["year"] == year - 1]
    cur = music_all[music_all["year"] == year]
    if prev.empty or cur.empty:
        return None
    a = cur.groupby("arkey")["min"].sum().nlargest(TOP_N)
    b = prev.groupby("arkey")["min"].sum().nlargest(TOP_N)
    entered = [k for k in a.index if k not in b.index]
    left = [k for k in b.index if k not in a.index]
    return {
        "stayed": len(set(a.index) & set(b.index)),
        "entered": [{**cat.artist(k), "minutes": r1(a[k])} for k in entered[:12]],
        "left": [{**cat.artist(k), "minutes": r1(b[k])} for k in left[:12]],
    }


def wrapped_audit(music, year, cat=None, first_artist=None):
    """What Spotify's own Wrapped would have counted: >= 30 s, before the
    mid-November cutoff, not incognito. Also Wrapped-style top lists from
    just those streams, and what happened after the cutoff."""
    if music.empty:
        return None
    cutoff = pd.Timestamp(year=year, month=11, day=16)
    under = music["ms_played"] < REAL_MS
    late = music["start_local"] >= cutoff
    incog = music["incognito_mode"]
    ok = ~under & ~late & ~incog
    out = {
        "cutoff": iso(cutoff),
        "streams": int(len(music)), "counted": int(ok.sum()), "counted_pct": pct(ok.sum(), len(music)),
        "under30": int(under.sum()), "after_cutoff": int((late & ~under).sum()),
        "incognito": int((incog & ~under & ~late).sum()),
        "minutes_missed": r1(music.loc[~ok, "min"].sum()),
        "minutes_counted": r1(music.loc[ok, "min"].sum()),
        "minutes_total": r1(music["min"].sum()),
    }
    if cat is None:
        return out
    w = music[ok]
    if not w.empty:
        # Wrapped ranks songs by streams and artists by minutes
        tg = w.groupby("tkey").agg(plays=("real", "size"), minutes=("min", "sum")).sort_values(
            ["plays", "minutes"], ascending=False).head(10)
        out["top_tracks"] = [{**cat.track(k), "plays": int(r.plays)} for k, r in tg.iterrows()]
        ag = w.groupby("arkey")["min"].sum().sort_values(ascending=False).head(10)
        out["top_artists"] = [{**cat.artist(k), "minutes": r1(v)} for k, v in ag.items()]
    after = music[late]
    if not after.empty:
        ar = after[after["real"]]
        top = None
        if not ar.empty:
            tk = ar.groupby("tkey").size().idxmax()
            top = {**cat.track(tk), "plays": int((ar["tkey"] == tk).sum())}
        found_late = 0
        if first_artist is not None:
            fa = first_artist[first_artist.index.isin(ar["arkey"].unique())]
            found_late = int(((fa >= cutoff) & (fa.dt.year == year)).sum())
        out["after"] = {"minutes": r1(after["min"].sum()), "days": int(after["date"].nunique()),
                        "top_track": top, "new_artists": found_late}
    return out


def period(df, cat, first_artist, first_year, label):
    """Stats shared by a single year and by all time."""
    music = df[df["content"] == "music"]
    mr = music[music["real"]]
    by_content = df.groupby("content")["min"].sum()
    out = {
        "label": label,
        "minutes": r1(df["min"].sum()),
        "minutes_by_content": {k: r1(v) for k, v in by_content.items()},
        "music_minutes": r1(music["min"].sum()),
        "plays": int(mr.shape[0]),
        "streams": int(df.shape[0]),
        "days_listened": int(df.loc[df["real"], "date"].nunique()),
        "unique_tracks": int(mr["tkey"].nunique()),
        "unique_artists": int(mr["arkey"].nunique()),
        "unique_albums": int(mr["alkey"].nunique()),
        "top_tracks": top_tracks(music, cat, by="top"),
        "top_tracks_plays": top_tracks(music, cat, by="plays"),
        "top_tracks_minutes": top_tracks(music, cat, by="minutes"),
        "top_artists": top_artists(music, cat, by="top"),
        "top_artists_plays": top_artists(music, cat, by="plays"),
        "top_artists_minutes": top_artists(music, cat, by="minutes"),
        "top_albums": top_albums(music, cat),
        "hours": [r1(df.loc[df["hour"] == h, "min"].sum()) for h in range(24)],
        "weekdays": [r1(df.loc[df["weekday"] == d, "min"].sum()) for d in range(7)],
        "week_hour": [[r1(v) for v in row] for row in
                      df.pivot_table(index="weekday", columns="hour", values="min", aggfunc="sum")
                        .reindex(index=range(7), columns=range(24)).fillna(0).values],
        "devices": {k: r1(v) for k, v in df.groupby("device")["min"].sum().sort_values(ascending=False).items()},
        "countries": {k or "??": r1(v) for k, v in df.groupby("conn_country")["min"].sum().sort_values(ascending=False).items()},
        "skip_rate": pct(music["skip"].sum(), len(music)),
        "short_rate": pct((~music["real"]).sum(), len(music)),
        "shuffle_rate": pct(music["shuffle"].sum(), len(music)),
        "offline_rate": pct(music["offline"].sum(), len(music)),
        "incognito_rate": pct(music["incognito_mode"].sum(), len(music)),
        "night_pct": pct(df.loc[df["hour"] < 5, "min"].sum(), df["min"].sum()),
        "reason_start": {str(k): int(v) for k, v in music["reason_start"].value_counts().head(8).items()},
        "sessions": sessions(df),
        "streak": streak(df),
        "biggest_day": biggest_day(df, music, cat),
        "marathons": [{**cat.track(r.tkey), "minutes": r1(r.min), "date": iso(r.date)}
                      for r in music.sort_values("ms_played", ascending=False)
                                    .drop_duplicates("tkey").head(5).itertuples()],
    }
    # rarity: the songs you really listened to; how popular they are comes from
    # Deezer (fetch_artwork.py) and is compared in the browser
    g = music.groupby("tkey").agg(minutes=("min", "sum"), plays=("real", "sum"))
    g = rank(g[g["plays"] >= 3], "top").head(RARITY_POOL)
    out["rarity_pool"] = []
    for k, r in g.iterrows():
        t = cat.track(k)
        cat.mark_pop(k)
        out["rarity_pool"].append({**t, "artist_key": artist_key(t["artist"]),
                                   "plays": int(r.plays), "minutes": r1(r.minutes)})
    # concentration
    am = music.groupby("arkey")["min"].sum().sort_values(ascending=False)
    tot = am.sum()
    out["concentration"] = {"top1_pct": pct(am.head(1).sum(), tot), "top5_pct": pct(am.head(5).sum(), tot),
                            "top10_pct": pct(am.head(10).sum(), tot), "top50_pct": pct(am.head(50).sum(), tot),
                            "artists": int(mr["arkey"].nunique())}  # == unique_artists
    out["artist_streak"] = artist_streak(mr, cat)
    out["skip_magnet"] = skip_magnet(music, cat)
    # a top artist's own top song
    for a in out["top_artists"][:10]:
        sub = mr[mr["arkey"] == a["key"]]
        if not sub.empty:
            tk = sub.groupby("tkey").size().idxmax()
            a["top_track"] = {**cat.track(tk), "plays": int((sub["tkey"] == tk).sum())}
    # first-ever play dates for the top songs/artists
    first_track = mr.groupby("tkey")["start_local"].min()
    for t in out["top_tracks"][:10]:
        t["first_played_in_period"] = iso(first_track.get(t["key"]))
    for a in out["top_artists"][:10]:
        a["first_played"] = iso(first_artist.get(a["key"]))
    return out


ARTIST_PAGES = 150        # lifetime top artists (by minutes) that get a page
ARTIST_PAGE_COVERS = 20   # of those, the top ones get covers for all 5 songs (the rest: their #1)


def artist_pages(music_all, first_artist, per_year, cat):
    """One page per notable artist: your whole history with them."""
    if music_all.empty:
        return {}
    by_min = music_all.groupby("arkey")["min"].sum().sort_values(ascending=False)
    keys = list(by_min.head(ARTIST_PAGES).index)
    seen = set(keys)
    for p in per_year.values():
        for a in p["top_artists"][:25]:
            if a["key"] not in seen:
                seen.add(a["key"])
                keys.append(a["key"])
    covers = set(by_min.head(ARTIST_PAGE_COVERS).index)
    sub = music_all[music_all["arkey"].isin(seen)]
    ym = sub["year"].astype(str) + "-" + sub["month"].map("{:02d}".format)
    months = sub.groupby(["arkey", ym])["min"].sum()
    years = sub.groupby(["arkey", "year"])["min"].sum()
    real = sub[sub["real"]]
    plays = real.groupby("arkey").size()
    last_real = real.groupby("arkey")["start_local"].max()
    first_any = sub.groupby("arkey")["start_local"].min()
    last_any = sub.groupby("arkey")["start_local"].max()
    tracks = sub.groupby(["arkey", "tkey"]).agg(minutes=("min", "sum"), plays=("real", "sum"))
    out = {}
    for k in keys:
        mo = {m: r1(v) for m, v in months.loc[k].items() if v > 0}
        tt = rank(tracks.loc[k], "top").head(5)
        top = []
        for i, (tk, r) in enumerate(tt.iterrows()):
            if r.plays <= 0 and r.minutes <= 0:
                continue
            top.append({**cat.track(tk, register=(i == 0 or k in covers)),
                        "plays": int(r.plays), "minutes": r1(r.minutes)})
        first = first_artist.get(k, first_any[k])
        out[k] = {**cat.artist(k), "first_played": iso(first),
                  "last_played": iso(last_real.get(k, last_any[k])),
                  "minutes": r1(by_min[k]), "plays": int(plays.get(k, 0)),
                  "peak_month": max(mo, key=mo.get) if mo else None, "months": mo,
                  "years": {str(y): r1(v) for y, v in years.loc[k].items() if v > 0},
                  "top_tracks": top}
    return out


# ---------------------------------------------------------------- account

def load_account(acc: Path, df: pd.DataFrame, export_date: pd.Timestamp) -> dict:
    def jload(pattern):
        hits = sorted(acc.glob("**/" + pattern)) if acc.exists() else []
        out = []
        for p in hits:
            try:
                out.append(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                pass
        return out

    lib = (jload("YourLibrary.json") or [{}])[0]
    searches = (jload("SearchQueries.json") or [[]])[0]
    taste = (jload("TasteProfile.json") or [{}])[0]

    playlists = []
    for data in jload("Playlist*.json"):
        for pl in data.get("playlists", []) or []:
            items = pl.get("items", []) or []
            playlists.append({"name": pl.get("name", "?"), "tracks": len(items),
                              "last_modified": pl.get("lastModifiedDate")})
    playlists.sort(key=lambda p: p["last_modified"] or "", reverse=True)

    def age_days(p):
        try:
            return (export_date - pd.Timestamp(p["last_modified"])).days
        except Exception:
            return None
    stale = [p for p in playlists if (age_days(p) or 0) > 365]

    music = df[df["content"] == "music"]
    plays_by_uri = music[music["real"]].groupby("spotify_track_uri").size()
    plays_by_key = music[music["real"]].groupby("tkey").size()
    liked = lib.get("tracks", []) or []
    liked_keys = set()
    liked_played = 0
    for t in liked:
        k = track_key(t.get("track"), t.get("artist"))
        liked_keys.add(k)
        if t.get("uri") in plays_by_uri.index or k in plays_by_key.index:
            liked_played += 1
    heavy_unliked = int(sum(1 for k, c in plays_by_key.items() if c >= 10 and k not in liked_keys))

    q = {}
    clicked = 0
    for s in searches:
        text = norm(s.get("searchQuery"))
        if text:
            q[text] = q.get(text, 0) + 1
        if s.get("searchInteractionURIs"):
            clicked += 1

    wrapped = {}
    for p in sorted(acc.glob("**/Wrapped*.json")) if acc.exists() else []:
        m = re.search(r"(\d{4})", p.name)
        try:
            w = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not m:
            continue
        wrapped[m.group(1)] = {
            "minutes": r1((w.get("yearlyMetrics") or {}).get("totalMsListened", 0) / 60000),
            "unique_artists": (w.get("topArtists") or {}).get("numUniqueArtists"),
            "genres": (w.get("topGenres") or {}).get("totalNumGenres"),
        }

    return {
        "library": {"liked_tracks": len(liked), "liked_played": liked_played,
                    "liked_never_played": len(liked) - liked_played,
                    "heavy_unliked": heavy_unliked,
                    "followed_artists": len(lib.get("artists", []) or []),
                    "saved_albums": len(lib.get("albums", []) or [])},
        "playlists": {"total": len(playlists), "stale": len(stale), "recent": playlists[:6]},
        "searches": {"total": len(searches), "clicked": clicked,
                     "top": [{"query": k, "count": v} for k, v in sorted(q.items(), key=lambda kv: -kv[1])[:10]]},
        "taste_profile": ((taste.get("tasteProfile") or {}).get("musicalIdentity") or "").strip(),
        "spotify_wrapped": wrapped,
    }


# ---------------------------------------------------------------- main

def read_config(config: Path | None) -> dict:
    """config.json is optional: {"timezone": "Europe/London", "home_country": "GB"}."""
    if config is None or not Path(config).exists():
        return {}
    try:
        cfg = json.loads(Path(config).read_text(encoding="utf-8"))
    except Exception as e:
        print(f"  ignoring {config}: {e}")
        return {}
    return cfg if isinstance(cfg, dict) else {}


def vs_last_year(df, y, cur, prev):
    """This year's minutes against last year's. A year that ends before
    Dec 31 (the export date) is compared with the same days of last year."""
    if not prev or prev["coverage"]["start"] > f"{y - 1}-01-01":
        return None
    end = pd.Timestamp(cur["coverage"]["end"])
    same = end < pd.Timestamp(year=y, month=12, day=31)
    through = pd.Timestamp(year=y - 1, month=12, day=31)
    if same:  # Feb 29 -> Feb 28
        through = pd.Timestamp(year=y - 1, month=end.month, day=28 if (end.month, end.day) == (2, 29) else end.day)
    mins = prev["minutes"]
    if same:
        mins = r1(df.loc[(df["year"] == y - 1) & (df["date"] <= through), "min"].sum())
    return {"prev_year": y - 1, "minutes": mins, "change_pct": pct(cur["minutes"] - mins, mins),
            "same_window": bool(same), "through": iso(through)}


def run(raw: Path, out: Path, config: Path | None = CONFIG) -> dict:
    """Build <out>/stats.json + catalog.json from the export in `raw`.
    Returns stats["meta"]. Raises FileNotFoundError if there's no history."""
    raw, out = Path(raw), Path(out)
    cfg = read_config(config)
    home_tz = cfg.get("timezone") or None
    if home_tz and not valid_zone(home_tz):
        print(f"  unknown timezone {home_tz!r} in config, guessing instead")
        home_tz = None
    home_country = (cfg.get("home_country") or "").strip().upper() or None

    print("Loading streaming history...")
    df = load_history(raw, home_tz, home_country)
    home_tz, tz_source = df.attrs["home_tz"], df.attrs["tz_source"]
    music_all = df[df["content"] == "music"]
    print(f"  {len(df):,} streams ({len(music_all):,} music), home {df.attrs['home_country'] or '?'}, "
          f"time zone {home_tz} ({tz_source})")
    cat = Catalog(music_all)
    home = df.attrs.get("home_country", "")
    trips = travel(df, home, cat)
    print(f"  travel: {len(trips['stays'])} stays abroad, {trips['blips']} short blips ignored")

    real_all = music_all[music_all["real"]]
    first_artist = real_all.groupby("arkey")["start_local"].min()
    first_track = real_all.groupby("tkey")["start_local"].min()
    years = sorted(int(y) for y in df["year"].unique())
    first_year = years[0]
    data_start = df["start_local"].min()
    export_date = df["start_local"].max()

    per_year = {}
    for y in years:
        d = df[df["year"] == y]
        music = d[d["content"] == "music"]
        mr = music[music["real"]]
        p = period(d, cat, first_artist, first_year, str(y))
        # coverage: a partial first/last year is flagged so the story can say so
        y0, y1 = pd.Timestamp(year=y, month=1, day=1), pd.Timestamp(year=y, month=12, day=31)
        cov_start, cov_end = max(y0, data_start.normalize()), min(y1, export_date.normalize())
        p["coverage"] = {"start": iso(cov_start), "end": iso(cov_end),
                         "days": int((cov_end - cov_start).days) + 1,
                         "partial": bool(cov_start > y0 or cov_end < y1 - pd.Timedelta(days=14))}
        # discovery — first year is a baseline: everything in it looks "new"
        new_keys = first_artist[(first_artist.dt.year == y)].index
        new_min = music[music["arkey"].isin(new_keys)].groupby("arkey")["min"].sum().sort_values(ascending=False)
        p["discovery"] = {
            "baseline": y == first_year,
            "new_artists": int(len(new_keys)),
            "new_tracks": int((first_track.dt.year == y).sum()),
            "new_artist_minutes_pct": pct(new_min.sum(), music["min"].sum()),
            "best_new": [],
        }
        for k, mins in new_min.head(5).items():
            sub = mr[mr["arkey"] == k]
            tk = sub.groupby("tkey").size().idxmax() if not sub.empty else None
            p["discovery"]["best_new"].append({
                **cat.artist(k), "minutes": r1(mins), "first_played": iso(first_artist[k]),
                "top_track": cat.track(tk) if tk else None})
        p["dormant_returns"] = dormant_returns(music_all, y, cat)
        p["rotation"] = rotation(music_all, y, cat)
        p["months"] = monthly(music, cat)
        p["phases"] = phases(p["months"], music, cat)
        p["daily_minutes"] = [[iso(k), r1(v)] for k, v in d.groupby("date")["min"].sum().items()]
        p["first_song"] = None
        if not mr.empty:
            f = mr.iloc[0]
            p["first_song"] = {**cat.track(f["tkey"]), "date": iso(f["date"]), "hour": int(f["hour"])}
        p["wrapped_audit"] = wrapped_audit(music, y, cat, first_artist)
        p["travel"] = travel_for_year(trips, y)
        p["vs_last_year"] = vs_last_year(df, y, p, per_year.get(str(y - 1)))
        per_year[str(y)] = p
        print(f"  {y}: {len(d):,} streams")

    print("All time...")
    life = period(df, cat, first_artist, first_year, "All time")
    life["years"] = []
    for y in years:
        p = per_year[str(y)]
        life["years"].append({
            "year": y, "minutes": p["minutes"], "plays": p["plays"],
            "new_artists": p["discovery"]["new_artists"],
            "top_artist": p["top_artists"][0] if p["top_artists"] else None,
            "top_track": p["top_tracks"][0] if p["top_tracks"] else None,
            "partial": p["coverage"]["partial"],
        })
    life["travel"] = trips
    life["coverage"] = {"start": iso(data_start), "end": iso(export_date),
                        "days": int((export_date - data_start).days) + 1, "partial": False}
    life["artist_pages"] = artist_pages(music_all, first_artist, per_year, cat)

    # 30 s previews: the songs the story features
    def want(t):
        if t and t.get("key"):
            cat.mark_preview(t["key"])
    for p in [life, *per_year.values()]:
        for t in p["top_tracks"][:5]:
            want(t)
        for a in p["top_artists"][:5]:
            want(a.get("top_track"))
        for al in p["top_albums"][:5]:
            for t in al.get("songs") or []:
                want(t)
        for ph in p.get("phases") or []:
            want(ph.get("track"))
        for st in (p.get("travel") or {}).get("stays") or []:
            want(st.get("top_track"))
        want((p.get("biggest_day") or {}).get("top_track"))
        want((p.get("artist_streak") or {}).get("top_track"))
        want(p.get("skip_magnet"))
        for b in ((p.get("discovery") or {}).get("best_new") or [])[:3]:
            want(b.get("top_track"))
    for y in life["years"]:
        want(y.get("top_track"))

    account = load_account(raw / "account", df, export_date)

    stats = {
        "meta": {
            "version": 3,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "timezone": home_tz,
            "timezone_source": tz_source,
            "first_play": iso(data_start),
            "last_play": iso(export_date),
            "years": years,
            "streams": int(len(df)),
            "home_country": home,
            "places": places_table({home, *(x["country"] for x in trips["stays"])}, home, home_tz),
            "rules": {"play_seconds": REAL_MS // 1000, "session_gap_minutes": SESSION_GAP_MIN,
                      "comeback_days": DORMANT_DAYS},
        },
        "lifetime": life,
        "per_year": per_year,
        "account": account,
    }

    out.mkdir(parents=True, exist_ok=True)
    (out / "stats.json").write_text(json.dumps(stats, ensure_ascii=False), encoding="utf-8")
    (out / "catalog.json").write_text(json.dumps(cat.items, ensure_ascii=False, indent=0), encoding="utf-8")
    kinds = {}
    for v in cat.items.values():
        kinds[v["kind"]] = kinds.get(v["kind"], 0) + 1
    print(f"Wrote {out / 'stats.json'} ({(out / 'stats.json').stat().st_size / 1024:.0f} KB), "
          f"catalog: {kinds}")
    return stats["meta"]


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build Rewrapped stats from a Spotify export.")
    ap.add_argument("--raw", default=str(ROOT / "data" / "raw"), help="folder with the unzipped export")
    ap.add_argument("--out", default=str(ROOT / "output"), help="where stats.json and catalog.json go")
    ap.add_argument("--config", default=str(CONFIG),
                    help='config.json with "timezone" / "home_country" (default: project config.json); '
                         '"none" to guess both from the data')
    args = ap.parse_args(argv)
    config = None if args.config.strip().lower() == "none" else Path(args.config)
    try:
        return run(Path(args.raw), Path(args.out), config)
    except FileNotFoundError as e:
        raise SystemExit(str(e))


if __name__ == "__main__":
    main()
