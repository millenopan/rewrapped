"""fetch_artwork.update() against a fake network: saving, resuming,
preview rechecks and album sizes. No real requests are made."""

import datetime
import json
import urllib.error

import pytest

import fetch_artwork as fa


def page(entity):
    data = {"props": {"pageProps": {"state": {"data": {"entity": entity}}}}}
    return f'<script id="__NEXT_DATA__" type="application/json">{json.dumps(data)}</script>'


class FakeNet:
    def __init__(self):
        self.calls = []
        self.fail_after = None      # every request after this many raises URLError
        self.previews = True

    def get(self, url, accept_json=False, ua=fa.UA, max_bytes=None):
        self.calls.append(url)
        if self.fail_after is not None and len(self.calls) > self.fail_after:
            raise urllib.error.URLError("offline")
        sid = url.rsplit("/", 1)[-1]
        if "/embed/track/" in url:
            return page({"name": sid, "duration": 200_000,
                         "artists": [{"name": "Band", "uri": "spotify:artist:BAND"}],
                         "visualIdentity": {"image": [{"url": "https://i.scdn.co/image/" + sid, "maxWidth": 640}]},
                         "audioPreview": {"url": "https://p.scdn.co/mp3-preview/" + sid} if self.previews else None})
        if "open.spotify.com/track/" in url:
            assert ua == fa.PLAIN_UA
            return ('<meta property="og:title" content="x"/>'
                    f'<meta name="music:album" content="https://open.spotify.com/album/AL{sid[:20]}"/>')
        if "/embed/album/" in url:
            return page({"type": "album", "name": "Album " + sid[2:5],
                         "trackList": [{"uri": f"spotify:track:x{i}", "duration": 240_000} for i in range(10)]})
        if "oembed" in url:
            return {"thumbnail_url": "https://i.scdn.co/image/ab6761610000517400"}
        if "api.deezer.com/search" in url:
            return {"data": [{"id": 1, "title": "Song", "artist": {"name": "Band", "id": 7},
                              "duration": 200, "rank": 5000}]}
        if "api.deezer.com/artist/" in url:
            return {"nb_fan": 4321}
        raise AssertionError(url)


@pytest.fixture
def env(tmp_path, monkeypatch):
    net = FakeNet()
    monkeypatch.setattr(fa, "http_get", net.get)
    monkeypatch.setattr(fa, "download", lambda url, dest: (dest.parent.mkdir(parents=True, exist_ok=True),
                                                            dest.write_bytes(b"x" * 600)))
    out = tmp_path / "out"
    out.mkdir()
    cat = {}
    for i in range(30):
        sid = f"T{i:021d}"
        cat[f"t:song {i}|band"] = {"kind": "track", "name": "Song", "artist": "Band", "uri": "spotify:track:" + sid,
                                   "uris": ["spotify:track:" + sid], "pop": i < 3, "preview": True}
    for i in range(4):
        sid = f"T{i:021d}"
        cat[f"al:album {i}|band"] = {"kind": "album", "name": f"Album {sid[:3]}", "artist": "Band",
                                     "uri": "spotify:track:" + sid}
    cat["ar:band"] = {"kind": "artist", "name": "Band", "tracks": [{"uri": "spotify:track:" + "T" + "0" * 21}]}
    (out / "catalog.json").write_text(json.dumps(cat), encoding="utf-8")

    def update(**kw):
        return fa.update(out, tmp_path / "art", tmp_path / "overrides.json", **kw)

    def art():
        return json.loads((out / "artwork.json").read_text(encoding="utf-8"))

    return net, cat, update, art, out


def test_network_failure_saves_and_rerun_resumes(env):
    net, cat, update, art, _ = env
    net.fail_after = 12
    res = update()
    assert not res["ok"] and "errors in a row" in res["stopped"]
    first = {k for k, v in art().items() if v.get("img")}
    assert len(first) >= 10
    net.fail_after, net.calls = None, []
    res = update()
    assert res["ok"], res
    a = art()
    assert all(a[k].get("img") for k in cat)
    # what the first run already fetched is not asked for again
    assert len(net.calls) == len(set(net.calls))
    done_track = next(k for k in first if k.startswith("t:"))
    sid = cat[done_track]["uri"].rsplit(":", 1)[1]
    assert f"https://open.spotify.com/embed/track/{sid}" not in net.calls


def test_unexpected_error_still_saves(env, monkeypatch):
    _, _, update, art, _ = env
    monkeypatch.setattr(fa, "SAVE_EVERY", 10_000)

    def progress(done, total, label):
        if done == 20:
            raise RuntimeError("cancelled")
    with pytest.raises(RuntimeError):
        update(progress=progress)
    assert sum(1 for v in art().values() if v.get("img")) >= 15


def test_progress_and_album_sizes(env):
    _, cat, update, art, _ = env
    seen = []
    res = update(progress=lambda d, t, label: seen.append((d, t, label)))
    assert res["ok"]
    total = seen[0][1]
    assert {t for _, t, _ in seen} == {total} and seen[-1] == (total, total, "Done")
    assert [d for d, _, _ in seen] == sorted(d for d, _, _ in seen)
    a = art()
    al = a["al:album 0|band"]
    assert al["tracks_total"] == 10 and al["runtime_min"] == 40.0
    assert a["t:song 0|band"]["dz_rank"] == 5000 and a["ar:band"]["dz_fans"] == 4321


def test_deezer_previews_dropped_and_rechecked(env):
    net, _, update, art, out = env
    net.previews = False
    update()
    a = art()
    old = (datetime.date.today() - datetime.timedelta(days=fa.PREVIEW_RECHECK_DAYS + 5)).isoformat()
    recent = datetime.date.today().isoformat()
    a["t:song 1|band"] = {**a["t:song 1|band"], "deezer_id": 99}
    del a["t:song 1|band"]["no_preview"]
    a["t:song 2|band"]["preview_checked"] = old
    a["t:song 3|band"]["preview_checked"] = recent
    (out / "artwork.json").write_text(json.dumps(a), encoding="utf-8")
    net.previews = True
    update()
    b = art()
    assert not any("deezer_id" in v for v in b.values())
    assert b["t:song 1|band"]["preview"] and b["t:song 2|band"]["preview"]
    assert b["t:song 3|band"]["no_preview"] and "preview" not in b["t:song 3|band"]


def test_offline_makes_no_requests(env):
    net, _, update, art, _ = env
    update()
    net.calls = []
    res = update(offline=True)
    assert res["ok"] and net.calls == [] and art()["al:album 1|band"]["tracks_total"] == 10
