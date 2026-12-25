import json
from datetime import datetime, timezone
from unittest.mock import Mock, patch

import requests
from django.core.cache import cache
from django.test import SimpleTestCase

from routing.services.weather import WeatherError, hourly_weather, weather_at

UTC = timezone.utc


def hourly(start_hour, rows):
    """Build an Open-Meteo style 'hourly' block. rows: (wind, gust, rain, showers, snow)."""
    times = [f'2026-12-18T{start_hour + i:02d}:00' for i in range(len(rows))]
    cols = list(zip(*rows))
    return {
        'hourly': {
            'time': times,
            'wind_speed_10m': list(cols[0]),
            'wind_gusts_10m': list(cols[1]),
            'rain': list(cols[2]),
            'showers': list(cols[3]),
            'snowfall': list(cols[4]),
        },
    }


def reply(data, status_code=200):
    response = Mock(status_code=status_code, ok=status_code < 400)
    response.json.return_value = data
    return response


@patch('routing.services.weather.requests.get')
class WeatherAtTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_picks_matching_hours_for_wind_and_rain(self, mock_get):
        # 14:00, 15:00, 16:00 UTC
        mock_get.return_value = reply(hourly(14, [
            (10, 15, 0.0, 0.0, 0.0),
            (20, 30, 0.1, 0.2, 0.0),   # rain total for 14:00-15:00
            (40, 50, 0.9, 0.0, 1.5),   # rain total for 15:00-16:00
        ]))
        # 14:40 -> nearest hour for wind is 15:00; rain for 14:00-15:00 is stamped 15:00.
        [sample] = weather_at([(32.78, -96.80, datetime(2026, 12, 18, 14, 40, tzinfo=UTC))])

        self.assertEqual(sample.wind_mph, 20)
        self.assertEqual(sample.gust_mph, 30)
        self.assertEqual(sample.rain_in_hr, 0.3)  # steady rain + showers
        self.assertEqual(sample.snow_in_hr, 0.0)
        self.assertEqual(sample.time, datetime(2026, 12, 18, 15, tzinfo=UTC))

    def test_gap_in_gusts_or_showers_keeps_the_hour(self, mock_get):
        # Risk needs only wind, rain and snow; a missing extra must not hide the whole hour.
        mock_get.return_value = reply(hourly(14, [(10, None, 0.0, None, 0.0), (20, None, 0.2, None, 0.0)]))
        [sample] = weather_at([(32.78, -96.80, datetime(2026, 12, 18, 14, 40, tzinfo=UTC))])
        self.assertEqual(sample.wind_mph, 20)
        self.assertEqual(sample.gust_mph, 20)  # no gust reading: use the wind itself
        self.assertEqual(sample.rain_in_hr, 0.2)

    def test_gap_in_wind_still_means_no_forecast(self, mock_get):
        mock_get.return_value = reply(hourly(14, [(None, 15, 0.0, 0.0, 0.0), (None, 30, 0.1, 0.0, 0.0)]))
        [sample] = weather_at([(32.78, -96.80, datetime(2026, 12, 18, 14, 40, tzinfo=UTC))])
        self.assertIsNone(sample)

    def test_local_time_zone_is_handled(self, mock_get):
        mock_get.return_value = reply(hourly(14, [(10, 15, 0, 0, 0), (20, 30, 0, 0, 0)]))
        central = datetime.fromisoformat('2026-12-18T08:10:00-06:00')  # 14:10 UTC
        [sample] = weather_at([(32.78, -96.80, central)])
        self.assertEqual(sample.wind_mph, 10)

    def test_nearby_stops_share_one_location(self, mock_get):
        mock_get.return_value = reply(hourly(14, [(10, 15, 0, 0, 0), (20, 30, 0, 0, 0)]))
        when = datetime(2026, 12, 18, 14, 0, tzinfo=UTC)
        weather_at([(32.7801, -96.8001, when), (32.7799, -96.7999, when)])
        params = mock_get.call_args.kwargs['params']
        self.assertEqual(params['latitude'], '32.78')

    def test_several_locations_come_back_in_order(self, mock_get):
        mock_get.return_value = reply([
            hourly(14, [(10, 15, 0, 0, 0), (11, 15, 0, 0, 0)]),
            hourly(14, [(50, 60, 0, 0, 0), (51, 60, 0, 0, 0)]),
        ])
        when = datetime(2026, 12, 18, 14, 0, tzinfo=UTC)
        samples = weather_at([(40.0, -90.0, when), (30.0, -95.0, when)])
        # Locations are sent sorted, so (30, -95) gets the first reply and (40, -90) the second.
        # Results must still come back in the order the stops were given.
        self.assertEqual([s.wind_mph for s in samples], [50, 10])

    def test_missing_hour_gives_none(self, mock_get):
        mock_get.return_value = reply(hourly(14, [(10, 15, 0, 0, 0), (None, None, None, None, None)]))
        [sample] = weather_at([(32.78, -96.80, datetime(2026, 12, 18, 14, 0, tzinfo=UTC))])
        self.assertIsNone(sample)

    def test_other_hours_on_the_same_day_reuse_the_cache(self, mock_get):
        mock_get.return_value = reply(hourly(0, [(10, 15, 0, 0, 0)] * 24))
        weather_at([(32.78, -96.80, datetime(2026, 12, 18, 8, 0, tzinfo=UTC))])
        weather_at([(32.78, -96.80, datetime(2026, 12, 18, 15, 0, tzinfo=UTC))])
        self.assertEqual(mock_get.call_count, 1)

    def test_repeat_lookup_uses_cache(self, mock_get):
        mock_get.return_value = reply(hourly(14, [(10, 15, 0, 0, 0), (20, 30, 0, 0, 0)]))
        stops = [(32.78, -96.80, datetime(2026, 12, 18, 14, 0, tzinfo=UTC))]
        weather_at(stops)
        weather_at(stops)
        self.assertEqual(mock_get.call_count, 1)

    def test_provider_refusal_is_explained_in_plain_words(self, mock_get):
        mock_get.return_value = reply(
            {'error': True, 'reason': "Parameter 'start_hour' is out of allowed range"}, 400)
        with self.assertRaisesMessage(WeatherError, 'No weather forecast is available for this departure time.'):
            weather_at([(32.78, -96.80, datetime(2027, 6, 1, tzinfo=UTC))])

    @patch('routing.services.weather.time.sleep')
    def test_usage_limit_says_to_wait_after_one_retry(self, sleep, mock_get):
        mock_get.return_value = reply(
            {'error': True, 'reason': 'Minutely API request limit exceeded. Please try again in one minute.'}, 429)
        with self.assertRaisesMessage(WeatherError, 'Please try again in a minute.'), \
                self.assertLogs('routing.services.weather', 'WARNING') as logs:
            weather_at([(10.0, -100.0, datetime(2027, 6, 2, tzinfo=UTC))])
        self.assertEqual(mock_get.call_count, 2)
        sleep.assert_called_once()
        # The exact reason is kept in the server log, to tell which limit was hit.
        self.assertIn('Minutely API request limit exceeded', logs.output[-1])

    @patch('routing.services.weather.time.sleep')
    def test_minute_limit_retry_that_works_gives_the_forecast(self, sleep, mock_get):
        limit = reply({'error': True, 'reason': 'Minutely API request limit exceeded.'}, 429)
        mock_get.side_effect = [limit, reply(hourly(0, [(10, 12, 0, 0, 0)] * 24))]
        with self.assertLogs('routing.services.weather', 'WARNING'):
            [weather] = weather_at([(32.78, -96.80, datetime(2026, 12, 18, 5, tzinfo=UTC))])
        self.assertEqual(weather.wind_mph, 10)
        self.assertEqual(mock_get.call_count, 2)

    @patch('routing.services.weather.time.sleep')
    def test_daily_limit_is_not_retried(self, sleep, mock_get):
        mock_get.return_value = reply({'error': True, 'reason': 'Daily API request limit exceeded.'}, 429)
        with self.assertRaisesMessage(WeatherError, 'free daily limit has been reached'), \
                self.assertLogs('routing.services.weather', 'WARNING'):
            weather_at([(10.0, -101.0, datetime(2027, 6, 2, tzinfo=UTC))])
        self.assertEqual(mock_get.call_count, 1)
        sleep.assert_not_called()

    def test_other_refusals_do_not_blame_the_departure(self, mock_get):
        mock_get.return_value = reply({'error': True, 'reason': 'Latitude must be in range of -90 to 90'}, 400)
        with self.assertRaisesMessage(WeatherError, 'Weather forecast is unavailable right now.'):
            weather_at([(11.0, -101.0, datetime(2027, 6, 3, tzinfo=UTC))])

    def test_network_failure_raises(self, mock_get):
        mock_get.side_effect = requests.Timeout()
        with self.assertRaises(WeatherError):
            weather_at([(32.78, -96.80, datetime(2026, 12, 18, tzinfo=UTC))])

    def test_reply_in_an_unexpected_shape_is_explained(self, mock_get):
        mock_get.return_value = reply({'latitude': 32.78})  # no 'hourly' block
        with self.assertLogs('routing.services.weather', 'WARNING'):
            with self.assertRaisesMessage(WeatherError, 'Weather forecast is unavailable right now.'):
                weather_at([(32.78, -96.80, datetime(2026, 12, 18, tzinfo=UTC))])

    def test_fewer_forecasts_than_places_is_explained(self, mock_get):
        mock_get.return_value = reply([hourly(0, [(10, 12, 0, 0, 0)])])  # one forecast for two places
        stops = [(32.78, -96.80, datetime(2026, 12, 18, tzinfo=UTC)),
                 (35.00, -100.00, datetime(2026, 12, 18, tzinfo=UTC))]
        with self.assertLogs('routing.services.weather', 'WARNING'):
            with self.assertRaises(WeatherError):
                weather_at(stops)

    def test_no_stops_makes_no_request(self, mock_get):
        self.assertEqual(weather_at([]), [])
        mock_get.assert_not_called()


@patch('routing.services.weather.requests.get')
class HourlyWeatherTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_one_sample_per_hour_including_both_ends(self, mock_get):
        # 14:00 to 17:00; rain stamped 15:00 covers 14:00-15:00.
        mock_get.return_value = reply(hourly(14, [
            (10, 15, 0.0, 0.0, 0.0),
            (20, 25, 0.2, 0.0, 0.0),
            (30, 35, 0.4, 0.0, 0.0),
            (40, 45, 0.6, 0.0, 0.0),
        ]))
        [series] = hourly_weather([(32.78, -96.80)], datetime(2026, 12, 18, 14, 25, tzinfo=UTC), 2)

        self.assertEqual([s.time.hour for s in series], [14, 15, 16])
        self.assertEqual([s.wind_mph for s in series], [10, 20, 30])
        self.assertEqual([s.rain_in_hr for s in series], [0.2, 0.4, 0.6])
        params = mock_get.call_args.kwargs['params']
        # Whole UTC days are fetched so other departure hours reuse the cache.
        self.assertEqual((params['start_hour'], params['end_hour']), ('2026-12-18T00:00', '2026-12-19T00:00'))

    def test_keeps_the_callers_order(self, mock_get):
        mock_get.return_value = reply([
            hourly(14, [(10, 15, 0, 0, 0), (10, 15, 0, 0, 0)]),
            hourly(14, [(50, 60, 0, 0, 0), (50, 60, 0, 0, 0)]),
        ])
        series = hourly_weather([(40.0, -90.0), (30.0, -95.0)], datetime(2026, 12, 18, 14, tzinfo=UTC), 0)
        self.assertEqual([s[0].wind_mph for s in series], [50, 10])


def http_reply(status_code, body):
    """A provider reply. A str body is sent as is (not JSON), anything else as JSON."""
    response = Mock(status_code=status_code, ok=status_code < 400)
    response.text = body if isinstance(body, str) else json.dumps(body)
    response.json.side_effect = lambda: json.loads(response.text)
    return response


MINUTE_LIMIT = {'error': True, 'reason': 'Minutely API request limit exceeded. Please try again in one minute.'}


@patch('routing.services.weather.time.sleep')
@patch('routing.services.weather.requests.get')
class OpenMeteoFailureTests(SimpleTestCase):
    """Every way Open-Meteo can fail gives a plain message, never a crash."""

    def setUp(self):
        cache.clear()

    def lookup(self, stops=None):
        stops = stops or [(32.78, -96.80, datetime(2026, 12, 18, tzinfo=UTC))]
        with self.assertLogs('routing.services.weather', 'WARNING') as logs:
            with self.assertRaises(WeatherError) as caught:
                weather_at(stops)
        return caught.exception, '\n'.join(logs.output)

    def test_timeout_says_it_took_too_long(self, mock_get, _sleep):
        mock_get.side_effect = requests.Timeout()
        error, _ = self.lookup()
        self.assertEqual(str(error), 'The weather service took too long to answer. Please try again.')

    def test_rate_limit_without_json_body_says_busy(self, mock_get, _sleep):
        mock_get.return_value = http_reply(429, '<html>Too Many Requests</html>')
        error, logs = self.lookup()
        self.assertIn('The weather service is busy', str(error))
        self.assertTrue(error.busy)
        self.assertIn('Too Many Requests', logs)

    def test_limit_refusals_are_busy_other_refusals_are_not(self, mock_get, _sleep):
        mock_get.return_value = http_reply(429, {'error': True, 'reason': 'Daily API request limit exceeded.'})
        self.assertTrue(self.lookup()[0].busy)
        mock_get.return_value = http_reply(400, {'error': True, 'reason': 'Latitude must be in range'})
        self.assertFalse(self.lookup()[0].busy)

    def test_server_error_with_html_body(self, mock_get, _sleep):
        mock_get.return_value = http_reply(502, '<html>Bad Gateway</html>')
        error, logs = self.lookup()
        self.assertEqual(str(error), 'Weather forecast is unavailable right now.')
        self.assertFalse(error.busy)
        self.assertIn('Bad Gateway', logs)

    def test_client_error_without_body(self, mock_get, _sleep):
        mock_get.return_value = http_reply(404, '')
        error, _ = self.lookup()
        self.assertEqual(str(error), 'Weather forecast is unavailable right now.')

    def test_ok_status_but_not_json(self, mock_get, _sleep):
        mock_get.return_value = http_reply(200, '<html>maintenance</html>')
        error, _ = self.lookup()
        self.assertEqual(str(error), 'Weather forecast is unavailable right now.')

    def test_json_in_unexpected_shape(self, mock_get, _sleep):
        for body in (None, 'null', [None], {'hourly': None}, {'hourly': {'time': ['2026-12-18T00:00']}}):
            with self.subTest(body=body):
                mock_get.return_value = http_reply(200, body)
                self.lookup()

    def test_only_one_retry_for_the_whole_lookup(self, mock_get, sleep):
        # 150 places make two batches; both hit the minute limit, but only the first waits.
        mock_get.return_value = http_reply(429, MINUTE_LIMIT)
        stops = [(10.0 + i / 10, -100.0, datetime(2026, 12, 18, tzinfo=UTC)) for i in range(150)]
        error, _ = self.lookup(stops)
        self.assertTrue(error.busy)
        self.assertEqual(sleep.call_count, 1)
        self.assertEqual(mock_get.call_count, 2)  # the first batch and its one retry; it stops there

    def test_later_batch_gets_the_one_retry_if_early_enough(self, mock_get, sleep):
        ok = reply([hourly(0, [(10, 12, 0, 0, 0)] * 24)] * 100)
        last = reply([hourly(0, [(10, 12, 0, 0, 0)] * 24)] * 50)
        mock_get.side_effect = [ok, http_reply(429, MINUTE_LIMIT), last]
        stops = [(10.0 + i / 10, -100.0, datetime(2026, 12, 18, tzinfo=UTC)) for i in range(150)]
        with self.assertLogs('routing.services.weather', 'WARNING'):
            samples = weather_at(stops)
        self.assertEqual(len(samples), 150)
        self.assertEqual(sleep.call_count, 1)

    def test_no_retry_once_the_lookup_has_taken_too_long(self, mock_get, sleep):
        mock_get.return_value = http_reply(429, MINUTE_LIMIT)
        # The clock says 11 s have passed by the time the refusal arrives.
        with patch('routing.services.weather.time.monotonic', side_effect=[0.0, 11.0]):
            error, _ = self.lookup()
        self.assertIn('Please try again in a minute.', str(error))
        sleep.assert_not_called()
        self.assertEqual(mock_get.call_count, 1)

    def test_earlier_batches_stay_cached_for_try_again(self, mock_get, _sleep):
        ok = reply([hourly(0, [(10, 12, 0, 0, 0)] * 24)] * 100)
        mock_get.side_effect = [ok, http_reply(429, MINUTE_LIMIT), http_reply(429, MINUTE_LIMIT)]
        stops = [(10.0 + i / 10, -100.0, datetime(2026, 12, 18, tzinfo=UTC)) for i in range(150)]
        self.lookup(stops)
        mock_get.side_effect = [reply([hourly(0, [(10, 12, 0, 0, 0)] * 24)] * 50)]
        self.assertEqual(len(weather_at(stops)), 150)
        self.assertEqual(len(mock_get.call_args.kwargs['params']['latitude'].split(',')), 50)
