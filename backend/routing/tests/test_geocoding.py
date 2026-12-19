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
