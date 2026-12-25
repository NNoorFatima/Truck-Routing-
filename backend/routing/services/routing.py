"""Get truck route options from the free public Valhalla server (OpenStreetMap data)."""

import hashlib
import json
import logging
from dataclasses import dataclass

import requests
from django.conf import settings
from django.core.cache import cache

from routing.domain.geo import haversine_miles

from . import ProviderError

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 30  # long trips can take a while to compute
CACHE_SECONDS = 60 * 60
ROUTE_COUNT = 3
# A second search with less weight on highways, used when the first finds fewer than 3 routes.
EXTRA_SEARCH = {'truck': {'use_highways': 0.3}}
# Routes closer than this in length are taken as the same road.
SAME_ROUTE_SHARE = 0.02
UNAVAILABLE = 'Route search is unavailable right now. Please try again in a moment.'


class RoutingError(ProviderError):
    """The routing provider could not be reached or sent a bad reply."""


class NoRouteFound(RoutingError):
    """The provider answered, but there is no truck route between the places."""


@dataclass
class Route:
    index: int
    distance_miles: float
    duration_seconds: float
    points: list        # [(lat, lon), ...] along the road
    cum_miles: list     # miles driven when reaching each point
    cum_seconds: list   # seconds driven when reaching each point
    trip_key: str = ''  # same for every route of one trip; lets callers cache work on it

    def summary(self):
        return {
            'index': self.index,
            'distance_miles': round(self.distance_miles, 1),
            'duration_hours': round(self.duration_seconds / 3600, 2),
        }


def get_routes(origin, destination):
    """Return up to 3 truck routes between two (lat, lon) points, fastest first."""
    payload = {
        'locations': [
            {'lat': origin[0], 'lon': origin[1]},
            {'lat': destination[0], 'lon': destination[1]},
        ],
        'costing': 'truck',
        'alternates': ROUTE_COUNT - 1,
        'units': 'miles',
    }

    digest = hashlib.sha1(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    cache_key = f'routes:{digest}'
    # Cache the built routes, not the raw reply, so decoding isn't repeated either.
    routes = cache.get(cache_key)
    if routes is None:
        trips = _trips(_fetch(payload))
        if len(trips) < ROUTE_COUNT:
            # Valhalla only sends alternatives it finds different enough, so it can return fewer than 3.
            trips = _add_distinct(trips, _extra_trips(payload))
        try:
            routes = [_build_route(trip) for trip in trips[:ROUTE_COUNT]]
        except (KeyError, TypeError, ValueError, IndexError, ZeroDivisionError) as exc:
            # A reply in an unexpected shape: report it plainly instead of crashing.
            raise RoutingError(UNAVAILABLE) from exc
        routes.sort(key=lambda r: r.duration_seconds)
        # Lines and heatmap grids are cached under this key, so it names these exact routes,
        # not just the request: new routes for the same trip must not reuse old shapes.
        shapes = json.dumps([[r.distance_miles, r.duration_seconds, r.points[0], r.points[-1], len(r.points)]
                             for r in routes])
        trip_key = f'{digest}:{hashlib.sha1(shapes.encode()).hexdigest()[:12]}'
        for i, route in enumerate(routes):
            route.index = i
            route.trip_key = trip_key
        cache.set(cache_key, routes, CACHE_SECONDS)
    return routes


def _trips(data):
    """The main trip and its alternatives. Alternatives in an odd shape are dropped."""
    if not _has_summary(data.get('trip')):
        logger.warning('Valhalla reply has no usable trip: %.300s', json.dumps(data))
        raise RoutingError(UNAVAILABLE)
    alternates = data.get('alternates')
    if not isinstance(alternates, list):
        alternates = []
    return [data['trip']] + [
        alt['trip'] for alt in alternates if isinstance(alt, dict) and _has_summary(alt.get('trip'))
    ]


def _has_summary(trip):
    try:
        return all(isinstance(trip['summary'][key], (int, float)) for key in ('time', 'length'))
    except (KeyError, TypeError):
        return False


def _extra_trips(payload):
    try:
        return _trips(_fetch({**payload, 'costing_options': EXTRA_SEARCH}))
    except RoutingError:
        return []  # the routes already found are still worth showing


def _add_distinct(trips, candidates):
    """Add candidates, fastest first, that are not the same road as one already kept."""
    kept = list(trips)
    for candidate in sorted(candidates, key=lambda t: t['summary']['time']):
        if len(kept) >= ROUTE_COUNT:
            break
        length = candidate['summary']['length']
        if all(abs(length - t['summary']['length']) > SAME_ROUTE_SHARE * t['summary']['length'] for t in kept):
            kept.append(candidate)
    return kept


def _fetch(payload):
    try:
        response = requests.post(
            settings.VALHALLA_URL,
            json=payload,
            headers={'User-Agent': 'truck-routing-app'},
            timeout=TIMEOUT_SECONDS,
        )
    except requests.Timeout as exc:
        logger.warning('Valhalla timed out: %r', exc)
        raise RoutingError('The route service took too long to answer. Please try again.') from exc
    except requests.RequestException as exc:
        logger.warning('Valhalla request failed: %r', exc)
        raise RoutingError(UNAVAILABLE) from exc

    # The user sees a plain message; the server log keeps the provider's exact reply.
    if response.status_code == 429:
        logger.warning('Valhalla rate limit (HTTP 429): %.300s', response.text)
        raise RoutingError('The route service is busy right now. Please try again in a minute.', busy=True)
    try:
        data = response.json()
    except ValueError:
        data = None  # e.g. an HTML error page

    # Valhalla answers 400 with a message when the places can't be connected.
    if response.status_code == 400 and isinstance(data, dict) and data.get('error'):
        logger.info('Valhalla found no route: %.300s', data['error'])
        if 'max distance' in str(data['error']).lower():
            raise NoRouteFound(
                'This trip is too long for the route service (about 930 miles in a '
                'straight line at most). Try a closer destination.')
        raise NoRouteFound('No truck route connects these places. Try points on or near a road.')
    if not response.ok or not isinstance(data, dict):
        logger.warning('Valhalla failed (HTTP %s): %.300s', response.status_code, response.text)
        raise RoutingError(UNAVAILABLE)
    return data


def _build_route(trip):
    # Only two stops are sent, so there is always one leg.
    leg = trip['legs'][0]
    points = decode_polyline(leg['shape'])

    seg_miles = [haversine_miles(points[i], points[i + 1]) for i in range(len(points) - 1)]
    seg_seconds = [0.0] * len(seg_miles)

    # Each maneuver covers a stretch of points and has its own drive time.
    # Spread that time over its segments by length, so ETAs follow real road speeds.
    for m in leg.get('maneuvers', []):
        begin, end = m['begin_shape_index'], m['end_shape_index']
        stretch = seg_miles[begin:end]
        total = sum(stretch)
        for offset, miles in enumerate(stretch):
            share = miles / total if total else 1 / len(stretch)
            seg_seconds[begin + offset] = m['time'] * share

    distance = trip['summary']['length']
    duration = trip['summary']['time']
    return Route(
        index=0,
        distance_miles=distance,
        duration_seconds=duration,
        points=points,
        # Scale so the last point matches the provider's totals exactly.
        cum_miles=_running_total(seg_miles, distance),
        cum_seconds=_running_total(seg_seconds, duration),
    )


def _running_total(values, target_total):
    raw_total = sum(values)
    scale = target_total / raw_total if raw_total else 0
    totals = [0.0]
    for value in values:
        totals.append(totals[-1] + value * scale)
    return totals


def decode_polyline(encoded, precision=6):
    """Decode a Google-style encoded polyline into [(lat, lon), ...]. Valhalla uses precision 6."""
    factor = 10 ** precision
    points = []
    index = lat = lon = 0
    while index < len(encoded):
        deltas = []
        for _ in range(2):
            shift = result = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)
        lat += deltas[0]
        lon += deltas[1]
        points.append((lat / factor, lon / factor))
    return points
