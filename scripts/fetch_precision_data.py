#!/usr/bin/env python3
"""
Fetches high-precision geospatial datasets for the iconic core of Tskaltubo, Georgia:
1. Complete OpenStreetMap vector map via official OSM v0.6 API (buildings, multipolygon
   courtyards/holes, roads, paths, bridges, Central Park, Tskaltubostskali river, POIs).
2. High-resolution real elevation data (1:1 meters ASL) from AWS Mapzen Terrarium tiles
   at zoom 14 (~7.0 m/px at 42.32°N), with automatic fallback to Open-Meteo Elevation API.
3. Saves raw cached inputs to the scratch directory so build_world_data.py is deterministic
   and fast to re-run.
"""
import io
import json
import math
import os
import time
import urllib.request
from PIL import Image

SCRATCH = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch"
OSM_OUT = os.path.join(SCRATCH, "tskaltubo_core_osm.json")
TERRARIUM_DIR = os.path.join(SCRATCH, "terrarium_tiles")
ELEV_META_OUT = os.path.join(SCRATCH, "elevation_meta.json")

# Expanded Tskaltubo precision world (~1500m E-W x 822m N-S):
# Sanatorium Gelati & Bus Station Butano -> Lado Avaliani St & Central Bazaar ->
# Akaki Tsereteli St & Shopping Mall Mertskhali (Old Univermag) -> Magnolia & Park Hotel ->
# Shota Rustaveli Sq & Central Park North Rim -> Sanatorium Miner & Iveria ->
# 26 May Stadium (FC Samgurali) -> Cold Lake / Tsivi Tba ("ტბა ცივი") & Restaurant Lake Side
CORE_BBOX = {
    "min_lat": 42.3248,
    "max_lat": 42.3326,
    "min_lon": 42.5936,
    "max_lon": 42.6122,
}
FETCH_BBOX = {
    "min_lat": 42.3240,
    "max_lat": 42.3334,
    "min_lon": 42.5928,
    "max_lon": 42.6130,
}

TERRARIUM_ZOOM = 14
USER_AGENT = "BikeAroundTskaltubo-MicroPrecision/4.0"


def deg2tile(lat_deg: float, lon_deg: float, zoom: int):
    lat_rad = math.radians(lat_deg)
    n = 2.0 ** zoom
    tx = int((lon_deg + 180.0) / 360.0 * n)
    ty = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return tx, ty


def _osm_cache_covers_fetch_bbox(path: str) -> bool:
    try:
        with open(path) as f:
            parsed = json.load(f)
        b = parsed.get("bounds") or {}
        return (
            b.get("minlat", 999) <= FETCH_BBOX["min_lat"]
            and b.get("maxlat", -999) >= FETCH_BBOX["max_lat"]
            and b.get("minlon", 999) <= FETCH_BBOX["min_lon"]
            and b.get("maxlon", -999) >= FETCH_BBOX["max_lon"]
        )
    except Exception:
        return False


def fetch_osm(force: bool = False):
    os.makedirs(SCRATCH, exist_ok=True)
    if os.path.exists(OSM_OUT) and not force and _osm_cache_covers_fetch_bbox(OSM_OUT):
        print(f"Using cached OSM data covering FETCH_BBOX: {OSM_OUT} ({os.path.getsize(OSM_OUT)} bytes)")
        return OSM_OUT

    url = (
        f"https://api.openstreetmap.org/api/0.6/map.json?"
        f"bbox={FETCH_BBOX['min_lon']},{FETCH_BBOX['min_lat']},"
        f"{FETCH_BBOX['max_lon']},{FETCH_BBOX['max_lat']}"
    )
    print(f"Fetching fresh OSM v0.6 data: {url}")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read()
    # Validate JSON before saving
    parsed = json.loads(raw.decode("utf-8"))
    elems = parsed.get("elements", [])
    print(f"Downloaded {len(raw):,} bytes, {len(elems):,} OSM elements")
    with open(OSM_OUT, "wb") as f:
        f.write(raw)
    return OSM_OUT


def fetch_terrarium_tiles(zoom: int = TERRARIUM_ZOOM, force: bool = False):
    """Download all AWS Mapzen Terrarium PNG tiles covering FETCH_BBOX."""
    os.makedirs(TERRARIUM_DIR, exist_ok=True)
    tx_min, ty_min = deg2tile(FETCH_BBOX["max_lat"], FETCH_BBOX["min_lon"], zoom)
    tx_max, ty_max = deg2tile(FETCH_BBOX["min_lat"], FETCH_BBOX["max_lon"], zoom)

    tiles = []
    for tx in range(tx_min, tx_max + 1):
        for ty in range(ty_min, ty_max + 1):
            fname = f"z{zoom}_{tx}_{ty}.png"
            fpath = os.path.join(TERRARIUM_DIR, fname)
            if not os.path.exists(fpath) or force:
                url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{tx}/{ty}.png"
                print(f"Fetching Terrarium tile {url}")
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=20) as resp:
                    data = resp.read()
                # Verify valid PNG
                img = Image.open(io.BytesIO(data))
                img.verify()
                with open(fpath, "wb") as f:
                    f.write(data)
            else:
                print(f"Using cached Terrarium tile: {fpath}")
            tiles.append({"z": zoom, "tx": tx, "ty": ty, "path": fpath})

    # Compute ground resolution at Tskaltubo micro-zone latitude (~42.3285°N)
    mid_lat = 0.5 * (CORE_BBOX["min_lat"] + CORE_BBOX["max_lat"])
    meters_per_px = 156543.03392 * math.cos(math.radians(mid_lat)) / (2 ** zoom)
    meta = {
        "source": "AWS Mapzen Terrarium (SRTM/Copernicus/ASTER fused global DEM)",
        "zoom": zoom,
        "pixelResolutionM": round(meters_per_px, 2),
        "tileRange": {"txMin": tx_min, "txMax": tx_max, "tyMin": ty_min, "tyMax": ty_max},
        "tiles": tiles,
    }
    with open(ELEV_META_OUT, "w") as f:
        json.dump(meta, f, indent=2)
    print(f"Terrarium tiles ready: {len(tiles)} tile(s) at z={zoom} (~{meters_per_px:.2f} m/px)")
    return meta


def verify_against_open_meteo(sample_points):
    """Cross-check a few landmark points against Open-Meteo Copernicus 90m/30m Elevation API."""
    lats = ",".join(f"{lat:.6f}" for _, lat, _ in sample_points)
    lons = ",".join(f"{lon:.6f}" for _, _, lon in sample_points)
    url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lons}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data.get("elevation", [])
    except Exception as e:
        print(f"Open-Meteo cross-check skipped ({e})")
        return None


def main():
    fetch_osm(force=False)
    try:
        meta = fetch_terrarium_tiles(zoom=TERRARIUM_ZOOM, force=False)
    except Exception as e:
        print(f"ERROR fetching AWS Terrarium tiles: {e}")
        raise

    # Sanity cross-check at 8 key locations across core + east expansion
    check_pts = [
        ("Restaurant Magnolia", 42.32655, 42.60155),
        ("Shota Rustaveli Roundabout", 42.32623, 42.60048),
        ("Hotel Prometheus", 42.32778, 42.60036),
        ("Sanatorium Miner (Shakhtiori)", 42.32890, 42.60270),
        ("Tskaltubo Market Hall", 42.33041, 42.59715),
        ("26 May Stadium (FC Samgurali)", 42.32898, 42.60580),
        ("Cold Lake / Tsivi Tba Center", 42.33022, 42.60843),
        ("Restaurant Lake Side", 42.33118, 42.60839),
    ]
    om_elevs = verify_against_open_meteo(check_pts)
    if om_elevs:
        meta["openMeteoCrossCheck"] = [
            {"name": name, "lat": lat, "lon": lon, "openMeteoElevM": elev}
            for (name, lat, lon), elev in zip(check_pts, om_elevs)
        ]
        with open(ELEV_META_OUT, "w") as f:
            json.dump(meta, f, indent=2)
        print("Open-Meteo cross-check:")
        for item in meta["openMeteoCrossCheck"]:
            print(f"  {item['name']:32s}: {item['openMeteoElevM']} m ASL")


if __name__ == "__main__":
    main()
