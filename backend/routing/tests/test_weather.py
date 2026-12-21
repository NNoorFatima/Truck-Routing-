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

    def test_usage_limit_says_to_wait(self, mock_get):
        mock_get.return_value = reply(
            {'error': True, 'reason': 'Minutely API request limit exceeded. Please try again in one minute.'}, 429)
        with self.assertRaisesMessage(WeatherError, 'Please try again in a minute.'), \
                self.assertLogs('routing.services.weather', 'WARNING') as logs:
            weather_at([(10.0, -100.0, datetime(2027, 6, 2, tzinfo=UTC))])
        # The exact reason is kept in the server log, to tell which limit was hit.
        self.assertIn('Minutely API request limit exceeded', logs.output[0])

    def test_other_refusals_do_not_blame_the_departure(self, mock_get):
        mock_get.return_value = reply({'error': True, 'reason': 'Latitude must be in range of -90 to 90'}, 400)
        with self.assertRaisesMessage(WeatherError, 'Weather forecast is unavailable right now.'):
            weather_at([(11.0, -101.0, datetime(2027, 6, 3, tzinfo=UTC))])

    def test_network_failure_raises(self, mock_get):
        mock_get.side_effect = requests.Timeout()
        with self.assertRaises(WeatherError):
            weather_at([(32.78, -96.80, datetime(2026, 12, 18, tzinfo=UTC))])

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
