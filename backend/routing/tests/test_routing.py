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

    def test_trip_key_names_the_routes_not_just_the_request(self, mock_post, _decode):
        # Map lines are cached under the trip key: different routes for the same trip need a new key.
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.return_value = valhalla_reply(200, {'trip': trip(5000, 100, maneuvers)})
        first = get_routes((30.0, -97.0), (32.0, -97.0))[0].trip_key

        cache.clear()  # the routes expire...
        mock_post.return_value = valhalla_reply(200, {'trip': trip(5200, 104, maneuvers)})  # ...and come back different
        second = get_routes((30.0, -97.0), (32.0, -97.0))[0].trip_key

        self.assertNotEqual(first, second)
        self.assertEqual(first.split(':')[0], second.split(':')[0])  # same request part

    def test_no_path_raises_no_route_found(self, mock_post, _decode):
        mock_post.return_value = valhalla_reply(400, {'error': 'No path could be found for input'})
        with self.assertRaisesMessage(NoRouteFound, 'No truck route connects these places'):
            get_routes((30.0, -97.0), (21.3, -157.8))

    def test_too_long_trip_gets_a_plain_message(self, mock_post, _decode):
        mock_post.return_value = valhalla_reply(400, {
            'error': 'Path distance exceeds the max distance limit: 1500000 meters'})
        with self.assertRaisesMessage(NoRouteFound, 'This trip is too long'):
            get_routes((34.05, -118.24), (40.71, -74.0))

    def test_network_failure_raises_routing_error(self, mock_post, _decode):
        mock_post.side_effect = requests.ConnectionError()
        with self.assertRaises(RoutingError):
            get_routes((30.0, -97.0), (32.0, -97.0))

    def test_repeat_request_uses_cache(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.return_value = valhalla_reply(200, {'trip': trip(100, 138, maneuvers)})
        get_routes((30.0, -97.0), (32.0, -97.0))
        calls = mock_post.call_count  # one route, so a second search for more was made too
        get_routes((30.0, -97.0), (32.0, -97.0))
        self.assertEqual(mock_post.call_count, calls)

    def test_tops_up_to_three_routes_with_a_second_search(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.side_effect = [
            valhalla_reply(200, {'trip': trip(16400, 288.3, maneuvers),
                                 'alternates': [{'trip': trip(19600, 346.5, maneuvers)}]}),
            # 287.0 is the same road as 288.3; 331.5 is new and faster than 365.2.
            valhalla_reply(200, {'trip': trip(25300, 365.2, maneuvers),
                                 'alternates': [{'trip': trip(15800, 287.0, maneuvers)},
                                                {'trip': trip(19900, 331.5, maneuvers)}]}),
        ]

        routes = get_routes((35.2, -101.8), (35.1, -106.7))

        self.assertEqual([r.distance_miles for r in routes], [288.3, 346.5, 331.5])
        self.assertEqual(mock_post.call_args_list[1].kwargs['json']['costing_options'],
                         {'truck': {'use_highways': 0.3}})

    def test_three_routes_need_no_second_search(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.return_value = valhalla_reply(200, {
            'trip': trip(5000, 100, maneuvers),
            'alternates': [{'trip': trip(4000, 110, maneuvers)}, {'trip': trip(6000, 90, maneuvers)}],
        })
        get_routes((30.0, -97.0), (32.0, -97.0))
        self.assertEqual(mock_post.call_count, 1)

    def test_a_failed_second_search_keeps_the_routes_found(self, mock_post, _decode):
        maneuvers = [{'begin_shape_index': 0, 'end_shape_index': 2, 'time': 100}]
        mock_post.side_effect = [
            valhalla_reply(200, {'trip': trip(5000, 100, maneuvers)}),
            requests.ConnectionError(),
        ]
        self.assertEqual(len(get_routes((30.0, -97.0), (32.0, -97.0))), 1)

