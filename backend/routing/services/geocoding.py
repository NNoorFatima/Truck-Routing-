"""Turn place names into coordinates, using the free Photon geocoder (OpenStreetMap data)."""

import hashlib
from dataclasses import asdict, dataclass

import requests
from django.conf import settings
from django.core.cache import cache

PHOTON_URL = 'https://photon.komoot.io/api/'
TIMEOUT_SECONDS = 5
CACHE_SECONDS = 60 * 60 * 24  # place coordinates rarely change


class GeocodingError(Exception):
    """The geocoding provider could not be reached or sent a bad reply."""


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float

    def to_dict(self):
        return asdict(self)


def search_places(query, limit=5):
    """Return up to `limit` places matching `query`, best match first."""
    query = ' '.join(query.split())  # tidy extra spaces so the cache key is stable
    if not query:
        return []

    # Hash the query so spaces and symbols are safe in any cache backend.
    digest = hashlib.sha1(query.lower().encode()).hexdigest()
    cache_key = f'geocode:{limit}:{digest}'
    cached = cache.get(cache_key)
    if cached is not None:
        return [Place(**p) for p in cached]

    places = _parse_features(_fetch(query, limit))
    cache.set(cache_key, [p.to_dict() for p in places], CACHE_SECONDS)
    return places


def _fetch(query, limit):
    params = {'q': query, 'limit': limit, 'lang': 'en'}
    bbox = getattr(settings, 'GEOCODING_BBOX', '')
    if bbox:
        params['bbox'] = bbox

    try:
        response = requests.get(
            PHOTON_URL,
            params=params,
            headers={'User-Agent': 'truck-routing-app'},
            timeout=TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        return response.json().get('features', [])
    except (requests.RequestException, ValueError) as exc:
        raise GeocodingError('Place search is unavailable right now.') from exc


def _parse_features(features):
    places = []
    seen = set()
    for feature in features:
        try:
            lon, lat = feature['geometry']['coordinates']
        except (KeyError, TypeError, ValueError):
            continue  # skip a malformed result instead of failing the whole search

        label = _build_label(feature.get('properties', {}))
        # The provider can return a city and its county with the same name; keep one.
        if label in seen:
            continue
        seen.add(label)
        places.append(Place(label=label, lat=float(lat), lon=float(lon)))
    return places


def _build_label(props):
    parts = [
        props.get('name'),
        props.get('city'),
        props.get('state'),
        props.get('countrycode') or props.get('country'),
    ]
    label = []
    for part in parts:
        if part and part not in label:
            label.append(part)
    return ', '.join(label)
