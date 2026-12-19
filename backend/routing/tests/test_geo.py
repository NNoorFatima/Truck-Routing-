from math import sin

from django.test import SimpleTestCase

from routing.domain.geo import _distance_to_segment, haversine_miles, simplify


class HaversineTests(SimpleTestCase):
    def test_one_degree_of_latitude_is_about_69_miles(self):
        self.assertAlmostEqual(haversine_miles((30, -97), (31, -97)), 69.1, delta=0.1)

    def test_same_point_is_zero(self):
        self.assertEqual(haversine_miles((30, -97), (30, -97)), 0)


class SimplifyTests(SimpleTestCase):
    def test_straight_line_keeps_only_its_ends(self):
        line = [(30 + i / 100, -97.0) for i in range(101)]
        self.assertEqual(simplify(line, 0.0003), [line[0], line[-1]])

    def test_keeps_a_real_corner(self):
        line = [(30.0, -97.0), (30.5, -97.0), (31.0, -97.0), (31.0, -96.5), (31.0, -96.0)]
        self.assertEqual(simplify(line, 0.0003), [(30.0, -97.0), (31.0, -97.0), (31.0, -96.0)])

    def test_no_dropped_point_is_further_than_the_tolerance(self):
        # A wiggly line: every original point must stay close to the simplified one.
        line = [(30 + i / 1000, -97 + 0.001 * ((i * 7919) % 13 - 6)) for i in range(2000)]
        tolerance = 0.002
        kept = simplify(line, tolerance)
        self.assertLess(len(kept), len(line))
        # Each dropped point must be close to the one kept segment that replaced it.
        kept_at = [line.index(p) for p in kept]
        for start, end in zip(kept_at, kept_at[1:]):
            for point in line[start:end + 1]:
                distance = _distance_to_segment(point, line[start], line[end])
                self.assertLessEqual(distance, tolerance + 1e-12)

    def test_short_lines_are_unchanged(self):
        self.assertEqual(simplify([(30, -97), (31, -97)], 0.0003), [(30, -97), (31, -97)])

    def test_very_long_curved_route(self):
        # 50,000 points along a gentle curve, longer than any real route.
        line = [(30 + i / 5000, -97 + sin(i / 5000)) for i in range(50000)]
        kept = simplify(line, 0.0003)
        self.assertEqual((kept[0], kept[-1]), (line[0], line[-1]))
        self.assertLess(len(kept), 1000)

    def test_repeated_points_are_handled(self):
        # Routes can repeat a point (e.g. at a stop); that must not divide by zero.
        line = [(30.0, -97.0), (30.0, -97.0), (30.5, -96.5), (30.0, -97.0), (31.0, -97.0)]
        self.assertEqual(simplify(line, 0.0003)[0], (30.0, -97.0))
