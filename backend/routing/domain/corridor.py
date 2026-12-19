"""Build a grid of points covering the band of land around the routes, for the weather heatmap."""

from dataclasses import dataclass
from math import ceil, cos, pi, radians, sqrt

from .geo import haversine_miles

BUFFER_MILES = 30        # how far either side of a route the heatmap reaches
SAMPLE_EVERY_MILES = 5   # route points used to test which cells are near a route
START_STEP_DEG = 0.1     # about 7 miles north-south; grows for long trips
MAX_CELLS = 250          # stays well inside the free weather API limit (about 600 places a minute)
MILES_PER_DEG_LAT = 69.0


@dataclass(frozen=True)
class Corridor:
    cells: list        # [(lat, lon), ...] cell centres, sorted
    step_lat: float    # cell height in degrees
    step_lon: float    # cell width in degrees


def build_corridor(routes, buffer_miles=BUFFER_MILES, max_cells=MAX_CELLS):
    """
    Cover every route with square-ish cells that lie within `buffer_miles` of it.
    Long trips get bigger cells so the count stays under `max_cells`.
    """
    samples = [p for route in routes for p in _sample_points(route)]
    mid_lat = sum(lat for lat, _ in samples) / len(samples)
    lat0 = min(lat for lat, _ in samples)
    lon0 = min(lon for _, lon in samples)

    step_lat = max(START_STEP_DEG, _estimated_step(routes, buffer_miles, max_cells))
    while True:
        # Widen east-west steps so cells stay roughly square away from the equator.
        step_lon = step_lat / cos(radians(mid_lat))
        cells = _cells_near(samples, lat0, lon0, step_lat, step_lon, buffer_miles)
        if len(cells) <= max_cells:
            return Corridor(sorted(cells), step_lat, step_lon)
        step_lat *= 1.2


def _estimated_step(routes, buffer_miles, max_cells):
    """
    Guess the cell size from the band's area, so the grid is usually built once or twice.
    Routes mostly overlap, so the longest one stands in for the band's length.
    """
    length = max(route.cum_miles[-1] for route in routes)
    area = length * 2 * buffer_miles + pi * buffer_miles ** 2
    return sqrt(area / max_cells) / MILES_PER_DEG_LAT


def _sample_points(route):
    """Route points roughly every SAMPLE_EVERY_MILES, plus the destination."""
    points, next_mile = [], 0.0
    for point, mile in zip(route.points, route.cum_miles):
        if mile >= next_mile:
            points.append(point)
            next_mile = mile + SAMPLE_EVERY_MILES
    points.append(route.points[-1])
    return points


def _cells_near(samples, lat0, lon0, step_lat, step_lon, buffer_miles):
    # Only look at the few cells around each sample, not the whole bounding box.
    # Cells are square in miles, so the reach is the same in both directions.
    reach = ceil(buffer_miles / (step_lat * MILES_PER_DEG_LAT)) + 1

    cells = set()
    for lat, lon in samples:
        ci = round((lat - lat0) / step_lat)
        cj = round((lon - lon0) / step_lon)
        for i in range(ci - reach, ci + reach + 1):
            for j in range(cj - reach, cj + reach + 1):
                centre = (round(lat0 + i * step_lat, 3), round(lon0 + j * step_lon, 3))
                if centre not in cells and haversine_miles(centre, (lat, lon)) <= buffer_miles:
                    cells.add(centre)
    return cells
