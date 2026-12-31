"""Pipeline rules, checked on tiny hand-made exports (no real data)."""

import json
from datetime import date
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import build  # noqa: E402


def rec(ts, ms, track=None, artist=None, album="LP", uri=None, **kw):
    r = {"ts": ts, "platform": "ios", "ms_played": ms, "conn_country": "US",
         "master_metadata_track_name": track, "master_metadata_album_artist_name": artist,
         "master_metadata_album_album_name": album, "spotify_track_uri": uri,
         "episode_name": None, "episode_show_name": None, "spotify_episode_uri": None,
         "audiobook_title": None, "audiobook_uri": None, "reason_start": "trackdone",
         "reason_end": "trackdone", "shuffle": False, "skipped": None, "offline": False,
         "incognito_mode": False}
    r.update(kw)
    return r


@pytest.fixture
def export(tmp_path):
    def make(rows):
        d = tmp_path / "raw" / "extended"
        d.mkdir(parents=True, exist_ok=True)
        (d / "Streaming_History_Audio_2025.json").write_text(json.dumps(rows), encoding="utf-8")
        return tmp_path / "raw"
    return make


def load(raw):
    return build.load_history(raw, "America/New_York", "US")


def test_same_title_different_artists_stay_separate(export):
    df = load(export([
        rec("2025-03-01T12:00:00Z", 200_000, "Home", "Artist A", uri="spotify:track:a"),
        rec("2025-03-01T12:05:00Z", 200_000, "Home", "Artist B", uri="spotify:track:b"),
    ]))
    assert df["tkey"].nunique() == 2


def test_single_and_album_version_merge(export):
    df = load(export([
        rec("2025-03-01T12:00:00Z", 200_000, "Song", "A", album="Song - Single", uri="spotify:track:1"),
        rec("2025-03-01T12:05:00Z", 200_000, "song", "A", album="The Album", uri="spotify:track:2"),
    ]))
    assert df["tkey"].nunique() == 1


def test_plays_need_30_seconds_and_skips_use_reason_end(export):
    df = load(export([
        rec("2025-03-01T12:00:00Z", 5_000, "X", "A", uri="spotify:track:1", reason_end="fwdbtn"),
        rec("2025-03-01T12:05:00Z", 29_999, "X", "A", uri="spotify:track:1"),
        rec("2025-03-01T12:10:00Z", 30_000, "X", "A", uri="spotify:track:1"),
    ]))
    assert int(df["real"].sum()) == 1
    assert int(df["skip"].sum()) == 1  # `skipped` is empty, reason_end says next


def test_start_time_drives_the_hour(export):
    # ends 05:10 UTC after 20 minutes -> started 04:50 UTC = 23:50 New York, previous day
    df = load(export([rec("2025-03-02T05:10:00Z", 20 * 60_000, "X", "A", uri="spotify:track:1")]))
    assert df.loc[0, "hour"] == 23
    assert str(df.loc[0, "date"].date()) == "2025-03-01"


def test_country_timezone(export):
    df = load(export([rec("2025-07-05T03:00:00Z", 60_000, "X", "A", uri="spotify:track:1", conn_country="JP")]))
    assert df.loc[0, "hour"] == 11  # 02:59 UTC start -> 11:59 Tokyo


def test_sessions_split_on_30_minutes_of_silence(export):
    df = load(export([
        rec("2025-03-01T12:00:00Z", 180_000, "X", "A", uri="spotify:track:1"),
        rec("2025-03-01T12:03:30Z", 180_000, "Y", "A", uri="spotify:track:2"),
        rec("2025-03-01T13:30:00Z", 180_000, "Z", "A", uri="spotify:track:3"),
    ]))
    assert build.sessions(df)["count"] == 2


def test_trips_ignore_vpn_blips(export):
    rows = []
    for day in range(1, 29):  # home all month, one session a day
        rows.append(rec(f"2025-03-{day:02d}T15:00:00Z", 200_000, "Y", "A", uri="spotify:track:y"))
    rows.append(rec("2025-03-05T18:00:00Z", 900_000, "V", "A", uri="spotify:track:v", conn_country="GB"))
    for day in (10, 11, 12):  # three days in Japan, two sessions each
        for h in (1, 6):
            rows.append(rec(f"2025-03-{day:02d}T{h:02d}:00:00Z", 200_000, "J", "A",
                            uri="spotify:track:j", conn_country="JP"))
    rows = [r for r in rows if not (r["conn_country"] == "US" and r["ts"][8:10] in ("10", "11", "12"))]
    df = load(export(rows))
    cat = build.Catalog(df[df["content"] == "music"])
    t = build.travel(df, "US", cat)
    assert [s["country"] for s in t["stays"]] == ["JP"]
    assert t["blips"] == 1
    assert [(f["from"], f["to"]) for f in t["flights"]] == [("US", "JP"), ("JP", "US")]


ROOT = Path(__file__).resolve().parent.parent
FIX_RAW = ROOT / "fixtures" / "raw"


def fixture_raw():
    if not FIX_RAW.exists():  # generated, not committed: make it (fixed seed, same every time)
        sys.path.insert(0, str(ROOT / "tools"))
        import make_fixture
        make_fixture.main()
    return FIX_RAW


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    """The synthetic fixture, built once. --config none: never the owner's config.json."""
    out = tmp_path_factory.mktemp("fixture_out")
    build.main(["--raw", str(fixture_raw()), "--out", str(out), "--config", "none"])
    stats = json.loads((out / "stats.json").read_text(encoding="utf-8"))
    cat = json.loads((out / "catalog.json").read_text(encoding="utf-8"))
    return stats, cat


def periods(s):
    return [("all", s["lifetime"])] + list(s["per_year"].items())


def test_fixture_builds(built):
    s, cat = built
    first = str(s["meta"]["years"][0])
    assert s["per_year"][first]["discovery"]["baseline"] is True
    assert s["per_year"][first]["coverage"]["partial"] is True
    p = s["per_year"]["2025"]
    names = [(t["name"], t["artist"]) for t in p["top_tracks"]]
    assert len(names) == len(set(names))
    assert s["account"]["library"]["liked_tracks"] > 0 and s["account"]["taste_profile"]
    m = [x["key"] for x in p["marathons"]]
    assert len(m) == len(set(m))
    assert all(t["plays"] <= t["minutes"] * 2 + 1 for t in p["top_tracks"])
    assert all(v.get("uri", "spotify:track:x").startswith("spotify:track:") for v in cat.values() if v["kind"] != "artist")
    for key, item in s["lifetime"]["artist_pages"].items():  # every page has an artist cover to look up
        assert cat[key]["kind"] == "artist"


# ---------------------------------------------------------------- invariants on the fixture

def test_hours_add_up_to_minutes(built):
    s, _ = built
    for label, p in periods(s):
        assert abs(sum(p["hours"]) - p["minutes"]) <= 24 * 0.05 + 0.1, label
        assert abs(sum(p["weekdays"]) - p["minutes"]) <= 7 * 0.05 + 0.1, label


def test_years_add_up_to_lifetime(built):
    s, _ = built
    years = s["per_year"].values()
    assert sum(p["plays"] for p in years) == s["lifetime"]["plays"]
    assert sum(p["streams"] for p in years) == s["lifetime"]["streams"]
    assert abs(sum(p["minutes"] for p in years) - s["lifetime"]["minutes"]) <= 0.05 * len(s["per_year"]) + 0.1


def test_concentration_counts_artists_with_real_plays(built):
    s, _ = built
    for label, p in periods(s):
        assert p["concentration"]["artists"] == p["unique_artists"], label


def test_flights_alternate_and_connect_stays(built):
    s, _ = built
    t = s["lifetime"]["travel"]
    home, stays, flights = t["home"], t["stays"], t["flights"]
    assert stays and flights
    assert all("days" in st and "nights" not in st for st in stays)
    assert flights[0]["from"] == home
    for a, b in zip(flights, flights[1:]):
        assert b["from"] == a["to"] and a["date"] <= b["date"]
    starts = {(st["country"], st["start"]) for st in stays}
    for f in flights:
        assert f["from"] != f["to"]
        assert f["to"] == home or (f["to"], f["date"]) in starts
    for st in stays:
        assert st["days"] >= st["days_listened"] >= 1
        assert st["days"] == (date.fromisoformat(st["end"]) - date.fromisoformat(st["start"])).days + 1
        assert (st["country"], st["start"]) in {(f["to"], f["date"]) for f in flights}
    for y, p in s["per_year"].items():
        assert all("nights" not in st for st in p["travel"]["stays"])


def test_full_year_comparison(built):
    s, _ = built
    for y, p in s["per_year"].items():
        v = p["vs_last_year"]
        prev = s["per_year"].get(str(int(y) - 1))
        if prev is None or prev["coverage"]["start"] > f"{int(y) - 1}-01-01":
            assert v is None, y
            continue
        if p["coverage"]["end"] == f"{y}-12-31":
            assert v["same_window"] is False and v["minutes"] == prev["minutes"], y
            assert v["through"] == f"{int(y) - 1}-12-31" and v["prev_year"] == int(y) - 1


def test_partial_last_year_uses_same_window(tmp_path):
    """An export taken mid-year compares against the same days of last year,
    not all of it (no fake -60% drops)."""
    src = fixture_raw()
    raw = tmp_path / "raw" / "extended"
    raw.mkdir(parents=True)
    for f in sorted(src.glob("**/Streaming_History_*.json")):
        rows = [r for r in json.loads(f.read_text(encoding="utf-8")) if r["ts"] < "2025-06-15T12:00:00Z"]
        if rows:
            (raw / f.name).write_text(json.dumps(rows), encoding="utf-8")
    meta = build.run(tmp_path / "raw", tmp_path / "out", None)
    assert meta["years"][-1] == 2025
    s = json.loads((tmp_path / "out" / "stats.json").read_text(encoding="utf-8"))
    p = s["per_year"]["2025"]
    v = p["vs_last_year"]
    end = p["coverage"]["end"]
    assert end.startswith("2025-06-1")
    assert v["same_window"] is True and v["prev_year"] == 2024
    assert v["through"] == "2024" + end[4:]
    window = sum(m for d, m in s["per_year"]["2024"]["daily_minutes"] if d <= v["through"])
    assert abs(v["minutes"] - window) <= 0.05 * len(s["per_year"]["2024"]["daily_minutes"]) + 0.1
    assert v["minutes"] < 0.7 * s["per_year"]["2024"]["minutes"]
    assert -30 < v["change_pct"] < 30  # the fixture listens about the same every year


def test_artist_streak_and_skip_magnet_on_fixture(built):
    s, _ = built
    life = s["lifetime"]
    for label, p in periods(s):
        st = p["artist_streak"]
        if st:
            assert st["days"] >= 3, label
            span = (date.fromisoformat(st["end"]) - date.fromisoformat(st["start"])).days + 1
            assert span == st["days"] and st["days"] <= p["days_listened"], label
            assert st["top_track"]["artist"] == st["name"] and st["key"].startswith("ar:")
            assert st["days"] <= life["artist_streak"]["days"]
        sm = p["skip_magnet"]
        if sm:
            assert sm["skips"] >= 5 and sm["plays"] >= 5 and sm["key"].startswith("t:"), label
    pages = life["artist_pages"]
    for p in s["per_year"].values():
        for a in p["top_artists"][:25]:
            assert a["key"] in pages
    for key, pg in pages.items():
        assert abs(sum(pg["months"].values()) - pg["minutes"]) <= 0.05 * len(pg["months"]) + 0.1
        assert abs(sum(pg["years"].values()) - pg["minutes"]) <= 0.05 * len(pg["years"]) + 0.1
        assert pg["peak_month"] in pg["months"] and len(pg["top_tracks"]) <= 5
        assert pg["first_played"] <= pg["last_played"]
    for p in [life, *s["per_year"].values()]:
        assert all("tracks_played" in al for al in p["top_albums"])


# ---------------------------------------------------------------- small hand-made exports

def test_artist_streak_and_skip_magnet_rules(export):
    rows = []
    for day in (1, 2, 3, 4):  # A four days running
        rows.append(rec(f"2025-03-{day:02d}T15:00:00Z", 200_000, "A1", "A", uri="spotify:track:a1"))
    for day in (10, 11):  # B only two
        rows.append(rec(f"2025-03-{day:02d}T15:00:00Z", 200_000, "B1", "B", uri="spotify:track:b1"))
    for i in range(6):  # X: played past 30 s, then skipped — six times
        rows.append(rec(f"2025-04-01T1{i}:00:00Z", 40_000, "X", "C", uri="spotify:track:x", reason_end="fwdbtn"))
    for i in range(9):  # Y: skipped a lot but never really played
        rows.append(rec(f"2025-04-02T1{i}:00:00Z", 5_000, "Y", "C", uri="spotify:track:y", reason_end="fwdbtn"))
    df = load(export(rows))
    music = df[df["content"] == "music"]
    cat = build.Catalog(music)
    st = build.artist_streak(music[music["real"]], cat)
    assert (st["name"], st["days"], st["start"], st["end"]) == ("A", 4, "2025-03-01", "2025-03-04")
    assert st["top_track"]["name"] == "A1"
    sm = build.skip_magnet(music, cat)
    assert (sm["name"], sm["skips"], sm["plays"]) == ("X", 6, 6)
    assert build.artist_streak(music[music["real"] & (music["artist_name"] == "B")], cat) is None


def test_unknown_country_stream_uses_its_own_zone(export):
    # home is GB; a stream from the US must be US time, not London
    df = build.load_history(export([
        rec("2025-03-02T05:10:00Z", 20 * 60_000, "X", "A", uri="spotify:track:1", conn_country="US"),
        rec("2025-03-02T05:10:00Z", 20 * 60_000, "Y", "A", uri="spotify:track:2", conn_country="MY"),
        rec("2025-03-02T05:10:00Z", 20 * 60_000, "Z", "A", uri="spotify:track:3", conn_country="ZZ"),
    ]), "Europe/London", "GB")
    hours = dict(zip(df["track_name"], df["hour"]))
    assert hours["X"] == 23   # 04:50 UTC -> 23:50 New York
    assert hours["Y"] == 12   # Kuala Lumpur, UTC+8
    assert hours["Z"] == 4    # unknown code -> home (London)
    assert df.attrs["tz_source"] == "config"


def test_country_zone_covers_every_country():
    assert build.country_zone("US") == "America/New_York"
    assert build.country_zone("RU") == "Europe/Moscow"
    assert build.country_zone("SA") == "Asia/Riyadh"
    assert build.country_zone("CA") == "America/Toronto"
    assert build.country_zone("AU") == "Australia/Sydney"
    assert build.country_zone("XK") == "Europe/Belgrade"
    assert build.country_zone("ZZ") is None
    tab = build.zone_tab()
    assert len(tab) > 200 and all(build.country_zone(c) for c in tab)


def west_coast_rows(country="US"):
    """A month of listening 9 am - midnight Los Angeles time (UTC-7 in summer)."""
    rows = []
    for day in range(1, 29):
        for la_hour in (9, 13, 18, 21, 23):
            utc = la_hour + 7
            d = day + utc // 24
            rows.append(rec(f"2025-06-{d:02d}T{utc % 24:02d}:30:00Z", 200_000, f"S{la_hour}", "A",
                            uri=f"spotify:track:{la_hour}", conn_country=country))
    return rows


def test_home_zone_guessed_from_sleep_pattern(export):
    df = build.load_history(export(west_coast_rows()))
    assert df.attrs["home_country"] == "US"
    assert df.attrs["home_tz"] == "America/Los_Angeles"
    assert df.attrs["tz_source"] == "guessed"
    assert set(df["hour"]) <= {9, 13, 18, 21, 23}


def test_single_zone_home_and_config_wins(export):
    raw = export(west_coast_rows("GB"))
    df = build.load_history(raw)
    assert (df.attrs["home_tz"], df.attrs["tz_source"]) == ("Europe/London", "guessed")
    df = build.load_history(raw, "Asia/Tokyo")
    assert (df.attrs["home_tz"], df.attrs["tz_source"]) == ("Asia/Tokyo", "config")


def test_run_with_config_file_and_missing_history(export, tmp_path):
    raw = export(west_coast_rows())
    cfg = tmp_path / "cfg.json"
    cfg.write_text(json.dumps({"timezone": "America/Chicago", "home_country": "us"}), encoding="utf-8")
    meta = build.run(raw, tmp_path / "out", cfg)
    assert (meta["timezone"], meta["timezone_source"], meta["home_country"]) == ("America/Chicago", "config", "US")
    meta = build.main(["--raw", str(raw), "--out", str(tmp_path / "out2"), "--config", "none"])
    assert (meta["timezone"], meta["timezone_source"]) == ("America/Los_Angeles", "guessed")
    empty = tmp_path / "empty"
    empty.mkdir()
    with pytest.raises(FileNotFoundError):
        build.run(empty, tmp_path / "out3", None)
    with pytest.raises(SystemExit):
        build.main(["--raw", str(empty), "--out", str(tmp_path / "out3"), "--config", "none"])
    assert not (tmp_path / "out3" / "stats.json").exists()
