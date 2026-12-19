"""Small geometry helpers shared by the routing and checkpoint code."""

from math import asin, cos, radians, sin, sqrt

EARTH_RADIUS_MILES = 3958.8


def simplify(points, tolerance_deg):
    """
    Drop points that barely change the line's shape (Douglas-Peucker).
    Keeps the first and last point; nothing moves by more than `tolerance_deg`.
    """
    if len(points) < 3:
        return list(points)

    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    # A loop with a stack instead of recursion, so very long routes can't hit Python's depth limit.
    while stack:
        first, last = stack.pop()
        far_index, far_dist = None, tolerance_deg
        for i in range(first + 1, last):
            dist = _distance_to_segment(points[i], points[first], points[last])
            if dist > far_dist:
                far_index, far_dist = i, dist
        if far_index is not None:
            keep[far_index] = True
            stack.append((first, far_index))
            stack.append((far_index, last))
    return [p for p, k in zip(points, keep) if k]


def _distance_to_segment(p, a, b):
    # Flat-map distance in degrees: fine at the tiny tolerances used for drawing.
    (py, px), (ay, ax), (by, bx) = p, a, b
    dx, dy = bx - ax, by - ay
    if dx == dy == 0:
        return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


def haversine_miles(a, b):
    """Straight-line distance in miles between two (lat, lon) points."""
    lat1, lon1 = map(radians, a)
    lat2, lon2 = map(radians, b)
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(sqrt(h))
