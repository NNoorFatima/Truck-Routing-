from datetime import datetime, timedelta, timezone

from django.test import SimpleTestCase

from routing.domain.checkpoints import place_checkpoints
from routing.services.routing import Route

DEPART = datetime(2026, 12, 18, 8, 0, tzinfo=timezone.utc)


def straight_route(total_miles, hours_per_point):
    """A simple route with a point every 10 miles; each 10 miles takes the given hours."""
    count = int(total_miles // 10)
    cum_miles = [i * 10.0 for i in range(count + 1)]
    if cum_miles[-1] < total_miles:
        cum_miles.append(float(total_miles))
    cum_seconds = [0.0]
    for i in range(1, len(cum_miles)):
        hours = hours_per_point[min(i - 1, len(hours_per_point) - 1)]
        step = (cum_miles[i] - cum_miles[i - 1]) / 10
        cum_seconds.append(cum_seconds[-1] + hours * step * 3600)
    points = [(30.0 + m / 69.0, -97.0) for m in cum_miles]
    return Route(0, total_miles, cum_seconds[-1], points, cum_miles, cum_seconds)


class PlaceCheckpointsTests(SimpleTestCase):
    def test_start_every_interval_and_destination(self):
        route = straight_route(120, [0.2])
        miles = [c.mile for c in place_checkpoints(route, 25, DEPART)]
        self.assertEqual(miles, [0, 25, 50, 75, 100, 120])

    def test_eta_follows_road_speed(self):
        # First 20 miles are slow (1 h per 10 mi), the rest fast (0.1 h per 10 mi).
        route = straight_route(60, [1, 1, 0.1])
        etas = {c.mile: c.eta for c in place_checkpoints(route, 10, DEPART)}
        self.assertEqual(etas[10], DEPART + timedelta(hours=1))
        self.assertEqual(etas[20], DEPART + timedelta(hours=2))
        self.assertEqual(etas[30], DEPART + timedelta(hours=2.1))

    def test_eta_between_route_points_is_blended(self):
        route = straight_route(50, [1])
        [_, cp, _] = place_checkpoints(route, 25, DEPART)
        self.assertEqual(cp.eta, DEPART + timedelta(hours=2.5))
        self.assertAlmostEqual(cp.lat, 30.0 + 25 / 69.0)

    def test_coverage_spans_whole_route_once(self):
        route = straight_route(120, [0.2])
        checkpoints = place_checkpoints(route, 50, DEPART)
        self.assertEqual(checkpoints[0].covers_from_mile, 0)
        self.assertEqual(checkpoints[-1].covers_to_mile, 120)
        for before, after in zip(checkpoints, checkpoints[1:]):
            self.assertEqual(before.covers_to_mile, after.covers_from_mile)
        self.assertAlmostEqual(sum(c.covered_miles for c in checkpoints), 120)

    def test_route_shorter_than_interval_has_start_and_end(self):
        route = straight_route(30, [0.2])
        self.assertEqual([c.mile for c in place_checkpoints(route, 50, DEPART)], [0, 30])

    def test_regular_checkpoint_next_to_destination_is_merged(self):
        route = straight_route(100.5, [0.2])
        self.assertEqual([c.mile for c in place_checkpoints(route, 50, DEPART)], [0, 50, 100.5])

    def test_rejects_bad_interval_and_naive_time(self):
        route = straight_route(100, [0.2])
        with self.assertRaises(ValueError):
            place_checkpoints(route, 30, DEPART)
        with self.assertRaises(ValueError):
            place_checkpoints(route, 25, datetime(2026, 12, 18, 8, 0))
