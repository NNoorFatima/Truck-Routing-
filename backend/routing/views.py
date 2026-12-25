from datetime import timezone

from django.core.cache import cache
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .domain.checkpoints import place_checkpoints
from .domain.corridor import build_corridor
from .domain.geo import simplify
from .domain.recommendation import recommend, score_route
from .domain.risk import assess
from .serializers import TripRequestSerializer
from .services.geocoding import GeocodingError, search_places
from .services.routing import NoRouteFound, RoutingError, get_routes
from .services.weather import WeatherError, hourly_weather, weather_at

MIN_QUERY_LENGTH = 2
MAX_QUERY_LENGTH = 200
HEATMAP_HOURS = 48
# About 33 m: invisible on the map, and cuts each route from ~11,000 points to ~1,000.
LINE_TOLERANCE_DEG = 0.0003
# Map lines and heatmap grids depend only on the routes, so keep them as long as the routes.
SHAPE_CACHE_SECONDS = 60 * 60


class TripError(Exception):
    """A problem to report to the user, with the HTTP status to answer with."""

    def __init__(self, message, status_code, fields=None):
        super().__init__(message)
        self.status = status_code
        self.fields = fields

    def response(self):
        body = {'error': str(self)}
        if self.fields:
            body['fields'] = self.fields
        return Response(body, status=self.status)


@api_view(['GET'])
def health(request):
    return Response({'status': 'ok'})


@api_view(['GET'])
def geocode(request):
    query = request.query_params.get('q', '').strip()
    if not MIN_QUERY_LENGTH <= len(query) <= MAX_QUERY_LENGTH:
        return Response(
            {'error': f'Enter between {MIN_QUERY_LENGTH} and {MAX_QUERY_LENGTH} characters.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        places = search_places(query)
    except GeocodingError as exc:
        return Response({'error': str(exc)}, status=_provider_status(exc))

    return Response({'results': [p.to_dict() for p in places]})


@api_view(['POST'])
def plan_trip(request):
    """Routes, checkpoints with weather and risk, and the recommended route, in one reply."""
    try:
        trip = _read_trip(request)
        found = _find_routes(trip)
        checkpoints = [place_checkpoints(r, trip['interval_miles'], trip['departure']) for r in found]
        weather = _checkpoint_weather(checkpoints)
    except TripError as exc:
        return exc.response()

    risks = [[assess(w, trip['load_lb']) for w in route_wx] for route_wx in weather]
    scores = [score_route(r, cps, rs) for r, cps, rs in zip(found, checkpoints, risks)]
    recommendation = recommend(scores)

    return Response({
        'trip': _trip_dict(trip),
        'recommendation': recommendation.to_dict(),
        'routes': [
            _route_dict(route, score, cps, wx, rs, route.index == recommendation.best_index)
            for route, score, cps, wx, rs in zip(found, scores, checkpoints, weather, risks)
        ],
    })


@api_view(['POST'])
def trip_heatmap(request):
    """Weather and risk for every hour from departure to +48 h, over the band around the routes."""
    try:
        trip = _read_trip(request)
        found = _find_routes(trip)
    except TripError as exc:
        return exc.response()

    corridor = _remember(found[0].trip_key, 'corridor', lambda: build_corridor(found))
    try:
        series = hourly_weather(corridor.cells, trip['departure'], HEATMAP_HOURS)
    except WeatherError as exc:
        return Response({'error': str(exc)}, status=_provider_status(exc))

    # Weather is stored by UTC hour, so label hours in UTC too (some zones are on the half hour).
    start = trip['departure'].astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    # Arrays are [hour][cell] so the slider can swap a whole hour at once.
    by_hour = list(zip(*series))
    return Response({
        'start': start.isoformat(),
        'hours': HEATMAP_HOURS,
        'cell_size_deg': {'lat': round(corridor.step_lat, 4), 'lon': round(corridor.step_lon, 4)},
        'cells': [[lat, lon] for lat, lon in corridor.cells],
        'risk': [[_risk_score(w, trip['load_lb']) for w in hour] for hour in by_hour],
        'wind_mph': [[_value(w, 'wind_mph', 1) for w in hour] for hour in by_hour],
        'rain_in_hr': [[_value(w, 'rain_in_hr', 2) for w in hour] for hour in by_hour],
        'snow_in_hr': [[_value(w, 'snow_in_hr', 2) for w in hour] for hour in by_hour],
    })


def _read_trip(request):
    serializer = TripRequestSerializer(data=request.data)
    if not serializer.is_valid():
        raise TripError('Please check the trip details.', status.HTTP_400_BAD_REQUEST,
                        serializer.errors)
    data = serializer.validated_data
    return {
        **data,
        'origin_point': (data['origin']['lat'], data['origin']['lon']),
        'destination_point': (data['destination']['lat'], data['destination']['lon']),
    }


def _find_routes(trip):
    try:
        return get_routes(trip['origin_point'], trip['destination_point'])
    except NoRouteFound as exc:
        raise TripError(str(exc), status.HTTP_422_UNPROCESSABLE_ENTITY)
    except RoutingError as exc:
        raise TripError(str(exc), _provider_status(exc))


def _checkpoint_weather(checkpoints):
    """One weather lookup for every checkpoint on every route, split back per route."""
    stops = [(c.lat, c.lon, c.eta) for route_cps in checkpoints for c in route_cps]
    try:
        samples = iter(weather_at(stops))
    except WeatherError as exc:
        raise TripError(str(exc), _provider_status(exc))
    return [[next(samples) for _ in route_cps] for route_cps in checkpoints]


def _provider_status(exc):
    # 503 tells the frontend the service is only busy (usage limits), so trying again later helps.
    return status.HTTP_503_SERVICE_UNAVAILABLE if exc.busy else status.HTTP_502_BAD_GATEWAY


def _trip_dict(trip):
    return {
        'origin': dict(trip['origin']),
        'destination': dict(trip['destination']),
        'departure': trip['departure'].isoformat(),
        'load_lb': trip['load_lb'],
        'interval_miles': trip['interval_miles'],
    }


def _route_dict(route, score, checkpoints, weather, risks, recommended):
    rated = [r.level for r in risks if r]
    return {
        **route.summary(),
        **score.to_dict(),
        'recommended': recommended,
        'arrival': checkpoints[-1].eta.replace(microsecond=0).isoformat(),
        'worst_level': max(rated).label if rated else None,
        'geometry': _remember(route.trip_key, f'line:{route.index}', lambda: [
            [round(lat, 5), round(lon, 5)] for lat, lon in simplify(route.points, LINE_TOLERANCE_DEG)
        ]),
        'checkpoints': [
            {
                **c.to_dict(),
                'weather': w.to_dict() if w else None,
                'risk': r.to_dict() if r else None,
            }
            for c, w, r in zip(checkpoints, weather, risks)
        ],
    }


def _remember(trip_key, name, compute):
    """Cache a result that depends only on the trip's routes. Routes built by hand have no key."""
    if not trip_key:
        return compute()
    return cache.get_or_set(f'{name}:{trip_key}', compute, SHAPE_CACHE_SECONDS)


def _risk_score(sample, load_lb):
    risk = assess(sample, load_lb)
    return int(risk.level) if risk else None


def _value(sample, field, decimals):
    return round(getattr(sample, field), decimals) if sample else None
