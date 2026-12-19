from datetime import datetime, timezone

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .domain.checkpoints import ALLOWED_INTERVALS, place_checkpoints
from .domain.corridor import build_corridor
from .domain.recommendation import recommend, score_route
from .domain.risk import assess
from .services.routing import NoRouteFound, RoutingError, get_routes
from .services.weather import WeatherError, hourly_weather, weather_at

HEATMAP_HOURS = 48


class TripError(Exception):
    """A problem with the trip request, with the HTTP status to answer with."""

    def __init__(self, message, status_code=status.HTTP_400_BAD_REQUEST):
        super().__init__(message)
        self.status = status_code


@api_view(['GET'])
def health(request):
    return Response({'status': 'ok'})


@api_view(['GET'])
def routes(request):
    try:
        trip = _read_trip(request)
        found = _find_routes(trip)
    except TripError as exc:
        return Response({'error': str(exc)}, status=exc.status)
    interval, departure, load_lb = trip['interval'], trip['departure'], trip['load_lb']

    checkpoints = [place_checkpoints(route, interval, departure) for route in found]

    # One weather lookup for every checkpoint on every route.
    stops = [(c.lat, c.lon, c.eta) for route_cps in checkpoints for c in route_cps]
    try:
        samples = iter(weather_at(stops))
    except WeatherError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

    weather = [[next(samples) for _ in route_cps] for route_cps in checkpoints]
    risks = [[assess(w, load_lb) for w in route_wx] for route_wx in weather]
    scores = [
        score_route(route, route_cps, route_risks)
        for route, route_cps, route_risks in zip(found, checkpoints, risks)
    ]

    return Response({
        'departure': departure.isoformat(),
        'interval_miles': interval,
        'load_lb': load_lb,
        'recommendation': recommend(scores).to_dict(),
        'routes': [
            {
                **route.summary(),
                **score.to_dict(),
                'checkpoints': [
                    _checkpoint_dict(c, w, r)
                    for c, w, r in zip(route_cps, route_wx, route_risks)
                ],
            }
            for route, score, route_cps, route_wx, route_risks
            in zip(found, scores, checkpoints, weather, risks)
        ],
    })


@api_view(['GET'])
def heatmap(request):
    """Weather and risk for every hour from departure to +48 h, over the band around the routes."""
    try:
        trip = _read_trip(request)
        found = _find_routes(trip)
    except TripError as exc:
        return Response({'error': str(exc)}, status=exc.status)

    corridor = build_corridor(found)
    try:
        series = hourly_weather(corridor.cells, trip['departure'], HEATMAP_HOURS)
    except WeatherError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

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
    """Check the trip inputs shared by the routes and heatmap endpoints."""
    params = request.query_params
    try:
        origin = _parse_point(params.get('from', ''))
        destination = _parse_point(params.get('to', ''))
    except ValueError:
        raise TripError("Give 'from' and 'to' as lat,lon, e.g. ?from=32.77,-96.79&to=41.87,-87.62")

    try:
        interval = int(params.get('interval', 25))
        if interval not in ALLOWED_INTERVALS:
            raise ValueError
    except ValueError:
        raise TripError(f'interval must be one of {ALLOWED_INTERVALS}.')

    try:
        load_lb = float(params.get('load', 0))
        if load_lb < 0:
            raise ValueError
    except ValueError:
        raise TripError('load must be a weight in pounds, 0 or more.')

    try:
        departure = _parse_departure(params.get('departure'))
    except ValueError:
        raise TripError(
            'departure must be an ISO time with a time zone, e.g. 2026-12-18T08:00:00-06:00')

    return {'origin': origin, 'destination': destination, 'interval': interval,
            'load_lb': load_lb, 'departure': departure}


def _find_routes(trip):
    try:
        return get_routes(trip['origin'], trip['destination'])
    except NoRouteFound as exc:
        raise TripError(str(exc), status.HTTP_422_UNPROCESSABLE_ENTITY)
    except RoutingError as exc:
        raise TripError(str(exc), status.HTTP_502_BAD_GATEWAY)


def _checkpoint_dict(checkpoint, sample, risk):
    return {
        **checkpoint.to_dict(),
        'weather': sample.to_dict() if sample else None,
        'risk': risk.to_dict() if risk else None,
    }


def _risk_score(sample, load_lb):
    risk = assess(sample, load_lb)
    return int(risk.level) if risk else None


def _value(sample, field, decimals):
    return round(getattr(sample, field), decimals) if sample else None


def _parse_point(text):
    """Turn 'lat,lon' into a (lat, lon) tuple, or raise ValueError."""
    lat, lon = (float(part) for part in text.split(','))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError('coordinates out of range')
    return lat, lon


def _parse_departure(text):
    """Read an ISO time with a time zone. No value means 'leave now'."""
    if not text:
        return datetime.now(timezone.utc).replace(microsecond=0)
    departure = datetime.fromisoformat(text)
    if departure.tzinfo is None:
        raise ValueError('time zone missing')
    return departure
