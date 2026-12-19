from unittest.mock import Mock, patch

import requests
from django.core.cache import cache
from django.test import SimpleTestCase

from routing.services.routing import NoRouteFound, RoutingError, decode_polyline, get_routes

# Three points in a straight line going north, about 69 miles apart.
POINTS = [(30.0, -97.0), (31.0, -97.0), (32.0, -97.0)]


def trip(time, length, maneuvers):
    return {
        'summary': {'time': time, 'length': length},
        'legs': [{'shape': 'unused-in-tests', 'maneuvers': maneuvers}],
    }


def valhalla_reply(status_code, data):
    response = Mock(status_code=status_code, ok=status_code < 400)
    response.json.return_value = data
    return response


class DecodePolylineTests(SimpleTestCase):
    def test_decodes_known_example(self):
        # The standard example from Google's polyline docs (precision 5).
        points = decode_polyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', precision=5)
        self.assertEqual(points, [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)])


@patch('routing.services.routing.decode_polyline', return_value=POINTS)
@patch('routing.services.routing.requests.post')
class GetRoutesTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_timing_follows_each_maneuver(self, mock_post, _decode):
        # First half is slow (2 h), second half is fast (1 h).
        maneuvers = [
            {'begin_shape_index': 0, 'end_shape_index': 1, 'time': 7200},
            {'begin_shape_index': 1, 'end_shape_index': 2, 'time': 3600},
            {'begin_shape_index': 2, 'end_shape_index': 2, 'time': 0},  # "arrive"
        ]
        mock_post.return_value = valhalla_reply(200, {'trip': trip(10800, 138.0, maneuvers)})

        [route] = get_routes((30.0, -97.0), (32.0, -97.0))

        self.assertEqual(route.cum_seconds, [0.0, 7200.0, 10800.0])
        self.assertAlmostEqual(route.cum_miles[1], 69.0, places=6)
        self.assertAlmostEqual(route.cum_miles[-1], 138.0, places=6)  # matches provider total

    def test_returns_three_routes_fastest_first(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.return_value = valhalla_reply(200, {
            'trip': trip(5000, 100, maneuvers),
            'alternates': [{'trip': trip(4000, 110, maneuvers)}, {'trip': trip(6000, 90, maneuvers)}],
        })

        routes = get_routes((30.0, -97.0), (32.0, -97.0))

        self.assertEqual([r.duration_seconds for r in routes], [4000, 5000, 6000])
        self.assertEqual([r.index for r in routes], [0, 1, 2])

    def test_no_path_raises_no_route_found(self, mock_post, _decode):
        mock_post.return_value = valhalla_reply(400, {'error': 'No path could be found for input'})
        with self.assertRaises(NoRouteFound):
            get_routes((30.0, -97.0), (21.3, -157.8))

    def test_network_failure_raises_routing_error(self, mock_post, _decode):
        mock_post.side_effect = requests.ConnectionError()
        with self.assertRaises(RoutingError):
            get_routes((30.0, -97.0), (32.0, -97.0))

    def test_repeat_request_uses_cache(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.return_value = valhalla_reply(200, {'trip': trip(100, 138, maneuvers)})
        get_routes((30.0, -97.0), (32.0, -97.0))
        get_routes((30.0, -97.0), (32.0, -97.0))
        self.assertEqual(mock_post.call_count, 1)


@patch('routing.views.get_routes')
class RoutesEndpointTests(SimpleTestCase):
    def test_bad_coordinates_are_rejected(self, mock_get):
        for params in [{}, {'from': '32.7', 'to': '41.8,-87.6'}, {'from': '95,0', 'to': '41.8,-87.6'}]:
            response = self.client.get('/api/routes/', params)
            self.assertEqual(response.status_code, 400)
        mock_get.assert_not_called()

    def test_no_route_returns_422(self, mock_get):
        mock_get.side_effect = NoRouteFound('No truck route found.')
        response = self.client.get('/api/routes/', {'from': '32.7,-96.7', 'to': '21.3,-157.8'})
        self.assertEqual(response.status_code, 422)

    def test_provider_failure_returns_502(self, mock_get):
        mock_get.side_effect = RoutingError('Route search is unavailable right now.')
        response = self.client.get('/api/routes/', {'from': '32.7,-96.7', 'to': '41.8,-87.6'})
        self.assertEqual(response.status_code, 502)

    def test_bad_interval_or_departure_is_rejected(self, mock_get):
        base = {'from': '32.7,-96.7', 'to': '41.8,-87.6'}
        for extra in [{'interval': '30'}, {'interval': 'x'}, {'departure': '2026-12-18T08:00'},
                      {'load': '-5'}, {'load': 'heavy'}]:
            response = self.client.get('/api/routes/', {**base, **extra})
            self.assertEqual(response.status_code, 400)
        mock_get.assert_not_called()
