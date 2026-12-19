"""Place weather checkpoints along a route and work out when the truck reaches each one."""

from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime, timedelta

ALLOWED_INTERVALS = (10, 25, 50)

# If the last regular checkpoint is this close to the destination, use the destination instead.
MERGE_WITH_DESTINATION_MILES = 1.0


@dataclass(frozen=True)
class Checkpoint:
    mile: float               # distance from the start along the road
    lat: float
    lon: float
    eta: datetime             # when the truck gets here
    covers_from_mile: float   # the stretch of road this checkpoint's weather stands for
    covers_to_mile: float

    @property
    def covered_miles(self):
        return self.covers_to_mile - self.covers_from_mile

    def to_dict(self):
        return {
            'mile': round(self.mile, 1),
            'lat': round(self.lat, 5),
            'lon': round(self.lon, 5),
            'eta': self.eta.replace(microsecond=0).isoformat(),
            'covers_from_mile': round(self.covers_from_mile, 1),
            'covers_to_mile': round(self.covers_to_mile, 1),
        }


def place_checkpoints(route, interval_miles, departure):
    """
    Return checkpoints at the start, every `interval_miles`, and at the destination.

    Each checkpoint stands for the road halfway back to the previous checkpoint and
    halfway on to the next one, so together they cover the whole route exactly once.
    """
    if interval_miles not in ALLOWED_INTERVALS:
        raise ValueError(f'Interval must be one of {ALLOWED_INTERVALS} miles.')
    if departure.tzinfo is None:
        raise ValueError('Departure time must include a time zone.')

    total = route.cum_miles[-1]
    miles = [0.0]
    mark = float(interval_miles)
    while mark < total - MERGE_WITH_DESTINATION_MILES:
        miles.append(mark)
        mark += interval_miles
    if total > 0:
        miles.append(total)

    checkpoints = []
    for i, mile in enumerate(miles):
        lat, lon, seconds = _position_at(route, mile)
        start = 0.0 if i == 0 else (miles[i - 1] + mile) / 2
        end = total if i == len(miles) - 1 else (mile + miles[i + 1]) / 2
        checkpoints.append(Checkpoint(
            mile=mile,
            lat=lat,
            lon=lon,
            eta=departure + timedelta(seconds=seconds),
            covers_from_mile=start,
            covers_to_mile=end,
        ))
    return checkpoints


def _position_at(route, mile):
    """Find the point and drive time at `mile` by blending the two nearest route points."""
    cum = route.cum_miles
    i = min(bisect_right(cum, mile) - 1, len(cum) - 2)
    i = max(i, 0)
    span = cum[i + 1] - cum[i]
    t = (mile - cum[i]) / span if span else 0.0

    (lat1, lon1), (lat2, lon2) = route.points[i], route.points[i + 1]
    seconds = route.cum_seconds[i] + t * (route.cum_seconds[i + 1] - route.cum_seconds[i])
    return lat1 + t * (lat2 - lat1), lon1 + t * (lon2 - lon1), seconds
