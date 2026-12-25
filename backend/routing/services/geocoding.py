"""Turn place names into coordinates, using the free Photon geocoder (OpenStreetMap data)."""

import hashlib
import logging
from dataclasses import asdict, dataclass

import requests
from django.conf import settings
from django.core.cache import cache

from . import ProviderError

logger = logging.getLogger(__name__)

PHOTON_URL = 'https://photon.komoot.io/api/'
TIMEOUT_SECONDS = 5
CACHE_SECONDS = 60 * 60 * 24  # place coordinates rarely change


UNAVAILABLE = 'Place search is unavailable right now. Please try again in a moment.'


class GeocodingError(ProviderError):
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
    except requests.Timeout as exc:
        logger.warning('Photon timed out: %r', exc)
        raise GeocodingError('Place search took too long to answer. Please try again.') from exc
    except requests.RequestException as exc:
        logger.warning('Photon request failed: %r', exc)
        raise GeocodingError(UNAVAILABLE) from exc

    # The user sees a plain message; the server log keeps the provider's exact reply.
    if response.status_code == 429:
        logger.warning('Photon rate limit (HTTP 429): %.300s', response.text)
        raise GeocodingError('Place search is busy right now. Please wait a moment and try again.', busy=True)
    if not response.ok:
        logger.warning('Photon failed (HTTP %s): %.300s', response.status_code, response.text)
        raise GeocodingError(UNAVAILABLE)
    try:
        features = response.json()['features']
    except (ValueError, KeyError, TypeError) as exc:
        logger.warning('Photon reply not understood: %.300s', response.text)
        raise GeocodingError(UNAVAILABLE) from exc
    if not isinstance(features, list):
        logger.warning('Photon reply not understood: %.300s', response.text)
        raise GeocodingError(UNAVAILABLE)
    return features


def _parse_features(features):
    places = []
    seen = set()
    for feature in features:
        try:
            lon, lat = feature['geometry']['coordinates']
            lat, lon = float(lat), float(lon)
        except (KeyError, TypeError, ValueError):
            continue  # skip a malformed result instead of failing the whole search

        props = feature.get('properties')
        label = _build_label(props if isinstance(props, dict) else {})
        # The provider can return a city and its county with the same name; keep one.
        if label in seen:
            continue
        seen.add(label)
        places.append(Place(label=label, lat=lat, lon=lon))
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
        part = str(part) if part else ''
        if part and part not in label:
            label.append(part)
    return ', '.join(label)
