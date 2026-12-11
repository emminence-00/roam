#!/usr/bin/env python3
"""Read-only YouTube Music discovery adapter for Roam.

Uses ytmusicapi's public, unauthenticated catalogue endpoints. It returns
metadata and links only; it never downloads, extracts, or serves audio.
"""
from __future__ import annotations

import json
import sys
from typing import Any


def text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return str(value)


def artists_of(item: dict[str, Any]) -> str:
    artists = item.get("artists") or []
    names = [text(a.get("name")) for a in artists if isinstance(a, dict) and a.get("name")]
    return ", ".join(names)


def normalize(item: dict[str, Any], source: str) -> dict[str, Any] | None:
    video_id = text(item.get("videoId"))
    title = text(item.get("title"))
    if not video_id or not title:
        return None
    thumbnails = item.get("thumbnails") or []
    thumbnail = ""
    if thumbnails and isinstance(thumbnails[-1], dict):
        thumbnail = text(thumbnails[-1].get("url"))
    album = item.get("album") or {}
    return {
        "id": video_id,
        "title": title[:180],
        "artists": artists_of(item)[:180],
        "album": text(album.get("name"))[:180] if isinstance(album, dict) else "",
        "duration": text(item.get("duration")),
        "thumbnail": thumbnail,
        "url": f"https://music.youtube.com/watch?v={video_id}",
        "source": source,
        "explicit": bool(item.get("isExplicit", False)),
    }


def run(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        from ytmusicapi import YTMusic
    except ImportError:
        return {
            "provider": "ytmusicapi",
            "available": False,
            "tracks": [],
            "message": "ytmusicapi is not installed. Run: python3 -m pip install -r services/music/requirements.txt",
        }

    client = YTMusic(language="en", location=text(payload.get("country", "ZZ")).upper()[:2] or "ZZ")
    mode = text(payload.get("mode", "search"))
    tracks: list[dict[str, Any]] = []
    country = text(payload.get("country", "ZZ")).upper()[:2] or "ZZ"

    if mode == "charts":
        charts = client.get_charts(country=country)
        # Current ytmusicapi may return charts as playlists, depending on auth
        # and region. Read the chart playlist where available, but never claim
        # that YouTube Music charts equal Instagram/TikTok audio trends.
        for section in ("songs", "videos"):
            section_data = charts.get(section)
            if isinstance(section_data, dict):
                items = section_data.get("items") or []
                for item in items:
                    if isinstance(item, dict):
                        normalized = normalize(item, f"YouTube Music {section} charts · {country}")
                        if normalized:
                            tracks.append(normalized)
                playlist_id = section_data.get("playlist")
                if playlist_id and len(tracks) < 30:
                    try:
                        playlist = client.get_playlist(text(playlist_id), limit=30)
                        for item in playlist.get("tracks", []):
                            if isinstance(item, dict):
                                normalized = normalize(item, f"YouTube Music chart playlist · {country}")
                                if normalized:
                                    tracks.append(normalized)
                    except Exception:
                        pass
            elif isinstance(section_data, list):
                for item in section_data:
                    if not isinstance(item, dict):
                        continue
                    normalized = normalize(item, f"YouTube Music {section} charts · {country}")
                    if normalized:
                        tracks.append(normalized)
                    playlist_id = item.get("playlistId")
                    if playlist_id and len(tracks) < 30:
                        try:
                            playlist = client.get_playlist(text(playlist_id), limit=30)
                            for track in playlist.get("tracks", []):
                                if isinstance(track, dict):
                                    normalized = normalize(track, f"YouTube Music chart playlist · {country}")
                                    if normalized:
                                        tracks.append(normalized)
                        except Exception:
                            pass
    else:
        query = text(payload.get("query", "")).strip()[:160]
        if not query:
            return {"provider": "ytmusicapi", "available": True, "tracks": [], "message": "Enter an artist, song, genre or mood to search."}
        results = client.search(query, filter="songs", limit=20)
        for item in results:
            if isinstance(item, dict):
                normalized = normalize(item, "YouTube Music search")
                if normalized:
                    tracks.append(normalized)

    # De-duplicate by video ID and cap response size.
    unique: dict[str, dict[str, Any]] = {}
    for track in tracks:
        unique.setdefault(track["id"], track)
    final_tracks = list(unique.values())[:30]
    return {
        "provider": "ytmusicapi",
        "available": True,
        "country": country,
        "mode": mode,
        "tracks": final_tracks,
        "market": "Global" if country == "ZZ" else country,
        "message": (
            "YouTube Music discovery results for the selected market. Global charts are used by default; select an ISO country code to explore a local market. "
            "These are music discovery signals, not Instagram or TikTok trending-audio rankings. Publishing must use audio licensed and available inside the destination platform."
        ),
    }


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.read() or "{}")
        result = run(request if isinstance(request, dict) else {})
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"provider": "ytmusicapi", "available": False, "tracks": [], "message": f"YouTube Music lookup failed: {str(exc)[:240]}"}))
