from types import SimpleNamespace

from django.test import SimpleTestCase

from routing.domain.corridor import build_corridor
from routing.domain.geo import haversine_miles


def straight_route(start, end, steps=200):
    """A route drawn as a straight line, with matching mile counts."""
    points = [
        (start[0] + (end[0] - start[0]) * i / steps, start[1] + (end[1] - start[1]) * i / steps)
        for i in range(steps + 1)
    ]
    miles = [0.0]
    for a, b in zip(points, points[1:]):
        miles.append(miles[-1] + haversine_miles(a, b))
    return SimpleNamespace(points=points, cum_miles=miles)


class BuildCorridorTests(SimpleTestCase):
    def test_every_cell_is_near_a_route(self):
        route = straight_route((32.0, -97.0), (34.0, -96.0))
        corridor = build_corridor([route], buffer_miles=30)
        for cell in corridor.cells:
            nearest = min(haversine_miles(cell, p) for p in route.points)
            self.assertLessEqual(nearest, 30.5)

    def test_every_part_of_the_route_has_a_cell_close_by(self):
        route = straight_route((32.0, -97.0), (34.0, -96.0))
        corridor = build_corridor([route], buffer_miles=30)
        half_diagonal = corridor.step_lat * 69 * 0.75
        for point in route.points[::10]:
            nearest = min(haversine_miles(point, c) for c in corridor.cells)
            self.assertLessEqual(nearest, half_diagonal)

    def test_covers_all_routes(self):
        east = straight_route((32.0, -97.0), (34.0, -95.0))
        west = straight_route((32.0, -97.0), (34.0, -99.0))
        cells = build_corridor([east, west]).cells
        self.assertTrue(any(lon > -95.5 for _, lon in cells))
        self.assertTrue(any(lon < -98.5 for _, lon in cells))

    def test_long_trips_use_bigger_cells_to_stay_under_the_cap(self):
        short = build_corridor([straight_route((32.0, -97.0), (32.5, -97.0))], max_cells=400)
        long = build_corridor([straight_route((30.0, -100.0), (45.0, -85.0))], max_cells=400)
        self.assertLessEqual(len(long.cells), 400)
        self.assertGreater(long.step_lat, short.step_lat)

    def test_cells_are_square_in_miles(self):
        corridor = build_corridor([straight_route((45.0, -100.0), (45.5, -99.0))])
        height = corridor.step_lat * 69.0
        width = haversine_miles((45.0, -100.0), (45.0, -100.0 + corridor.step_lon))
        self.assertAlmostEqual(width, height, delta=0.5)

    def test_cells_are_unique_and_sorted(self):
        cells = build_corridor([straight_route((32.0, -97.0), (34.0, -96.0))]).cells
        self.assertEqual(cells, sorted(set(cells)))
