from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.test import SimpleTestCase

from routing.services.routing import NoRouteFound, RoutingError
from routing.services.weather import WeatherError

SOON = datetime.now(timezone.utc) + timedelta(hours=2)


def trip(**changes):
    body = {
        'origin': {'lat': 32.78, 'lon': -96.80, 'label': 'Dallas, Texas, US'},
        'destination': {'lat': 41.88, 'lon': -87.62, 'label': 'Chicago, Illinois, US'},
        'departure': SOON.isoformat(),
        'load_lb': 30_000,
        'interval_miles': 25,
    }
    body.update(changes)
    return body


class TripValidationTests(SimpleTestCase):
    """Bad input is refused before any outside service is called."""

    def setUp(self):
        patcher = patch('routing.views.get_routes', side_effect=AssertionError('must not be called'))
        self.get_routes = patcher.start()
        self.addCleanup(patcher.stop)

    def post(self, body, url='/api/trips/plan/'):
        return self.client.post(url, body, content_type='application/json')

    def assert_rejected(self, body, field, url='/api/trips/plan/'):
        response = self.post(body, url)
        self.assertEqual(response.status_code, 400, response.content)
        data = response.json()
        self.assertEqual(data['error'], 'Please check the trip details.')
        self.assertIn(field, data['fields'])
        return data['fields'][field]

    def test_missing_fields(self):
        response = self.post({})
        fields = response.json()['fields']
        self.assertEqual(set(fields), {'origin', 'destination', 'departure', 'load_lb'})

    def test_coordinates_out_of_range(self):
        self.assert_rejected(trip(origin={'lat': 95, 'lon': -96.8}), 'origin')
        self.assert_rejected(trip(destination={'lat': 41.8, 'lon': -190}), 'destination')
        self.assert_rejected(trip(origin={'lat': 'north', 'lon': -96.8}), 'origin')

    def test_same_origin_and_destination(self):
        errors = self.assert_rejected(
            trip(destination={'lat': 32.7801, 'lon': -96.8001}), 'destination')
        self.assertIn('at least 1 mile', errors[0])

    def test_load_limits(self):
        self.assertEqual(self.assert_rejected(trip(load_lb=-1), 'load_lb'), ['Load cannot be negative.'])
        self.assertEqual(self.assert_rejected(trip(load_lb=80_001), 'load_lb'),
                         ['Load cannot be more than 80,000 lb (the US truck weight limit).'])
        self.assert_rejected(trip(load_lb='heavy'), 'load_lb')

    def test_heaviest_legal_load_is_allowed(self):
        self.get_routes.side_effect = NoRouteFound('stop here')
        self.assertEqual(self.post(trip(load_lb=80_000)).status_code, 422)

    def test_interval_must_be_10_25_or_50(self):
        self.assert_rejected(trip(interval_miles=30), 'interval_miles')
        self.assertEqual(self.post(trip(interval_miles=30)).json()['fields']['interval_miles'],
                         ['Choose a checkpoint interval of 10, 25 or 50 miles.'])

    def test_departure_needs_a_time_zone(self):
        naive = SOON.replace(tzinfo=None).isoformat()
        errors = self.assert_rejected(trip(departure=naive), 'departure')
        self.assertIn('time zone', errors[0])

    def test_departure_must_be_a_date(self):
        self.assert_rejected(trip(departure='tomorrow morning'), 'departure')

    def test_departure_window(self):
        past = datetime.now(timezone.utc) - timedelta(hours=2)
        errors = self.assert_rejected(trip(departure=past.isoformat()), 'departure')
        self.assertEqual(errors, ['Departure cannot be in the past.'])

        late = datetime.now(timezone.utc) + timedelta(days=8)
        errors = self.assert_rejected(trip(departure=late.isoformat()), 'departure')
        self.assertEqual(errors, ['Departure must be within the next 7 days.'])

    def test_leaving_just_now_is_allowed(self):
        # A few minutes ago still counts as "now", so filling in the form slowly is fine.
        self.get_routes.side_effect = NoRouteFound('stop here')
        recent = datetime.now(timezone.utc) - timedelta(minutes=10)
        self.assertEqual(self.post(trip(departure=recent.isoformat())).status_code, 422)

    def test_heatmap_uses_the_same_checks(self):
        self.assert_rejected(trip(load_lb=-1), 'load_lb', url='/api/trips/heatmap/')

    def test_only_post_is_allowed(self):
        response = self.client.get('/api/trips/plan/')
        self.assertEqual(response.status_code, 405)
        self.assertEqual(response.json(), {'error': 'Method "GET" not allowed.'})

    def test_broken_json_is_a_clean_400(self):
        response = self.client.post('/api/trips/plan/', '{not json', content_type='application/json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {'error': 'The request body is not valid JSON.'})


class ProviderFailureTests(SimpleTestCase):
    def post(self, url='/api/trips/plan/'):
        return self.client.post(url, trip(), content_type='application/json')

    @patch('routing.views.get_routes', side_effect=NoRouteFound('No truck route found: too far.'))
    def test_no_route_is_422_with_the_reason(self, _):
        response = self.post()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {'error': 'No truck route found: too far.'})

    @patch('routing.views.get_routes', side_effect=RoutingError('Route search is unavailable right now.'))
    def test_routing_down_is_502(self, _):
        self.assertEqual(self.post().status_code, 502)
        self.assertEqual(self.post('/api/trips/heatmap/').status_code, 502)

    @patch('routing.views.weather_at', side_effect=WeatherError('Weather forecast is unavailable right now.'))
    @patch('routing.views.get_routes')
    def test_weather_down_is_502(self, get_routes, _):
        from routing.tests.test_checkpoints import straight_route
        get_routes.return_value = [straight_route(120, [0.2])]
        response = self.post()
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json(), {'error': 'Weather forecast is unavailable right now.'})


    @patch('routing.views.get_routes')
    def test_busy_routing_is_503_with_the_message(self, get_routes):
        get_routes.side_effect = RoutingError('The route service is busy.', busy=True)
        for url in ('/api/trips/plan/', '/api/trips/heatmap/'):
            response = self.post(url)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {'error': 'The route service is busy.'})

    @patch('routing.views.hourly_weather')
    @patch('routing.views.weather_at')
    @patch('routing.views.get_routes')
    def test_busy_weather_is_503_with_the_message(self, get_routes, weather_at, hourly_weather):
        from routing.tests.test_checkpoints import straight_route
        get_routes.return_value = [straight_route(120, [0.2])]
        weather_at.side_effect = hourly_weather.side_effect = WeatherError('The weather service is busy.', busy=True)
        for url in ('/api/trips/plan/', '/api/trips/heatmap/'):
            response = self.post(url)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {'error': 'The weather service is busy.'})


class UnexpectedErrorTests(SimpleTestCase):
    @patch('routing.views.get_routes', side_effect=RuntimeError('a bug'))
    def test_a_crash_still_answers_in_the_usual_shape(self, _):
        with self.assertLogs('routing.exceptions', 'ERROR'):
            response = self.client.post('/api/trips/plan/', trip(), content_type='application/json')
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json(), {'error': 'Something went wrong on our side. Please try again.'})


@patch('routing.views.get_routes', side_effect=NoRouteFound('stop here'))
class CorsTests(SimpleTestCase):
    def test_frontend_origin_is_allowed(self, _):
        response = self.client.post('/api/trips/plan/', trip(), content_type='application/json',
                                    HTTP_ORIGIN='http://localhost:5173')
        self.assertEqual(response['Access-Control-Allow-Origin'], 'http://localhost:5173')

    def test_other_origins_are_not(self, _):
        response = self.client.post('/api/trips/plan/', trip(), content_type='application/json',
                                    HTTP_ORIGIN='http://evil.example')
        self.assertNotIn('Access-Control-Allow-Origin', response)


class SmallEndpointTests(SimpleTestCase):
    def test_health(self):
        self.assertEqual(self.client.get('/api/health/').json(), {'status': 'ok'})

    @patch('routing.views.hourly_weather', side_effect=WeatherError('Weather forecast is unavailable right now.'))
    @patch('routing.views.get_routes')
    def test_heatmap_weather_down_is_502(self, get_routes, _):
        from routing.tests.test_checkpoints import straight_route
        get_routes.return_value = [straight_route(120, [0.2])]
        response = self.client.post('/api/trips/heatmap/', trip(), content_type='application/json')
        self.assertEqual(response.status_code, 502)
