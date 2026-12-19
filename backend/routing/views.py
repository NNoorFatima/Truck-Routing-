from datetime import datetime, timezone

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .domain.checkpoints import ALLOWED_INTERVALS, place_checkpoints
from .services.routing import NoRouteFound, RoutingError, get_routes


@api_view(['GET'])
def health(request):
    return Response({'status': 'ok'})


@api_view(['GET'])
def routes(request):
    try:
        origin = _parse_point(request.query_params.get('from', ''))
        destination = _parse_point(request.query_params.get('to', ''))
    except ValueError:
        return Response(
            {'error': "Give 'from' and 'to' as lat,lon, e.g. ?from=32.77,-96.79&to=41.87,-87.62"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        interval = int(request.query_params.get('interval', 25))
        if interval not in ALLOWED_INTERVALS:
            raise ValueError
    except ValueError:
        return Response(
            {'error': f'interval must be one of {ALLOWED_INTERVALS}.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        departure = _parse_departure(request.query_params.get('departure'))
    except ValueError:
        return Response(
            {'error': 'departure must be an ISO time with a time zone, e.g. 2026-12-18T08:00:00-06:00'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        found = get_routes(origin, destination)
    except NoRouteFound as exc:
        return Response({'error': str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    except RoutingError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

    return Response({
        'departure': departure.isoformat(),
        'interval_miles': interval,
        'routes': [
            {
                **route.summary(),
                'checkpoints': [c.to_dict() for c in place_checkpoints(route, interval, departure)],
            }
            for route in found
        ],
    })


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
