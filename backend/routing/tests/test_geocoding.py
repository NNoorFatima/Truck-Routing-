import json
from unittest.mock import Mock, patch

import requests
from django.core.cache import cache
from django.test import SimpleTestCase

from routing.services.geocoding import GeocodingError, search_places


def feature(lon, lat, **props):
    return {'geometry': {'coordinates': [lon, lat]}, 'properties': props}


def photon_reply(*features):
    response = Mock()
    response.json.return_value = {'features': list(features)}
    response.raise_for_status.return_value = None
    return response


@patch('routing.services.geocoding.requests.get')
class SearchPlacesTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_returns_label_and_coordinates(self, mock_get):
        mock_get.return_value = photon_reply(
            feature(-96.79, 32.77, name='Dallas', state='Texas', countrycode='US'),
        )
        [place] = search_places('Dallas')
        self.assertEqual(place.label, 'Dallas, Texas, US')
        self.assertEqual((place.lat, place.lon), (32.77, -96.79))  # provider sends lon first

    def test_drops_duplicate_labels_and_bad_results(self, mock_get):
        mock_get.return_value = photon_reply(
            feature(-96.79, 32.77, name='Dallas', state='Texas', countrycode='US'),
            feature(-96.77, 32.76, name='Dallas', state='Texas', countrycode='US'),
            {'properties': {'name': 'No geometry'}},
        )
        self.assertEqual(len(search_places('Dallas')), 1)

    def test_blank_query_skips_the_provider(self, mock_get):
        self.assertEqual(search_places('   '), [])
        mock_get.assert_not_called()

    def test_repeat_search_uses_cache(self, mock_get):
        mock_get.return_value = photon_reply(feature(-96.79, 32.77, name='Dallas'))
        search_places('Dallas')
        search_places('  dallas ')
        self.assertEqual(mock_get.call_count, 1)

    def test_network_failure_raises_geocoding_error(self, mock_get):
        mock_get.side_effect = requests.Timeout()
        with self.assertRaises(GeocodingError):
            search_places('Dallas')


@patch('routing.views.search_places')
class GeocodeEndpointTests(SimpleTestCase):
    def test_too_short_query_is_rejected(self, mock_search):
        response = self.client.get('/api/geocode/', {'q': 'D'})
        self.assertEqual(response.status_code, 400)
        mock_search.assert_not_called()

    def test_provider_failure_returns_502(self, mock_search):
        mock_search.side_effect = GeocodingError('Place search is unavailable right now.')
        response = self.client.get('/api/geocode/', {'q': 'Dallas'})
        self.assertEqual(response.status_code, 502)

    def test_success_returns_results(self, mock_search):
        from routing.services.geocoding import Place
        mock_search.return_value = [Place('Dallas, Texas, US', 32.77, -96.79)]
        response = self.client.get('/api/geocode/', {'q': 'Dallas'})
        self.assertEqual(response.json(), {
            'results': [{'label': 'Dallas, Texas, US', 'lat': 32.77, 'lon': -96.79}],
        })


def http_reply(status_code, body):
    """A provider reply. A str body is sent as is (not JSON), anything else as JSON."""
    response = Mock(status_code=status_code, ok=status_code < 400)
    response.text = body if isinstance(body, str) else json.dumps(body)
    response.json.side_effect = lambda: json.loads(response.text)
    return response


@patch('routing.services.geocoding.requests.get')
class PhotonFailureTests(SimpleTestCase):
    """Every way Photon can fail gives a plain message, never a crash."""

    def setUp(self):
        cache.clear()

    def search(self):
        with self.assertLogs('routing.services.geocoding', 'WARNING') as logs:
            with self.assertRaises(GeocodingError) as caught:
                search_places('Dallas')
        return caught.exception, '\n'.join(logs.output)

    def test_timeout_says_it_took_too_long(self, mock_get):
        mock_get.side_effect = requests.Timeout()
        error, _ = self.search()
        self.assertEqual(str(error), 'Place search took too long to answer. Please try again.')
        self.assertFalse(error.busy)

    def test_connection_error_is_unavailable(self, mock_get):
        mock_get.side_effect = requests.ConnectionError()
        error, _ = self.search()
        self.assertIn('Place search is unavailable right now.', str(error))

    def test_rate_limit_says_busy_and_logs_the_reply(self, mock_get):
        mock_get.return_value = http_reply(429, '<html>Too Many Requests</html>')
        error, logs = self.search()
        self.assertEqual(str(error), 'Place search is busy right now. Please wait a moment and try again.')
        self.assertTrue(error.busy)
        self.assertIn('Too Many Requests', logs)

    def test_server_error_with_html_body(self, mock_get):
        mock_get.return_value = http_reply(502, '<html>Bad Gateway</html>')
        error, logs = self.search()
        self.assertIn('Place search is unavailable right now.', str(error))
        self.assertFalse(error.busy)
        self.assertIn('HTTP 502', logs)

    def test_client_error_with_json_body(self, mock_get):
        mock_get.return_value = http_reply(400, {'message': 'bbox is invalid'})
        error, logs = self.search()
        self.assertIn('Place search is unavailable right now.', str(error))
        self.assertIn('bbox is invalid', logs)

    def test_client_error_with_empty_body(self, mock_get):
        mock_get.return_value = http_reply(403, '')
        error, _ = self.search()
        self.assertIn('Place search is unavailable right now.', str(error))

    def test_ok_status_but_not_json(self, mock_get):
        mock_get.return_value = http_reply(200, '<html>maintenance</html>')
        error, _ = self.search()
        self.assertIn('Place search is unavailable right now.', str(error))

    def test_json_in_unexpected_shape(self, mock_get):
        for body in ([1, 2], {'features': None}, {'type': 'FeatureCollection'}, None):
            with self.subTest(body=body):
                mock_get.return_value = http_reply(200, body)
                error, _ = self.search()
                self.assertIn('Place search is unavailable right now.', str(error))

    def test_odd_features_are_skipped(self, mock_get):
        mock_get.return_value = http_reply(200, {'features': [
            'not a feature',
            {'geometry': {'coordinates': ['x', 'y']}},
            {'geometry': {'coordinates': [-96.79, 32.77]}, 'properties': None},
            {'geometry': {'coordinates': [-97.3, 32.7]}, 'properties': {'name': 'Fort Worth', 'state': 48}},
        ]})
        places = search_places('Dallas')
        self.assertEqual([(p.label, p.lat) for p in places], [('', 32.77), ('Fort Worth, 48', 32.7)])


@patch('routing.views.search_places')
class GeocodeBusyEndpointTests(SimpleTestCase):
    def test_busy_provider_returns_503_with_the_message(self, mock_search):
        mock_search.side_effect = GeocodingError('Place search is busy right now.', busy=True)
        response = self.client.get('/api/geocode/', {'q': 'Dallas'})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {'error': 'Place search is busy right now.'})
