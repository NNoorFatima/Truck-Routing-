from datetime import datetime, timezone

from django.test import SimpleTestCase

from routing.domain.risk import RiskLevel, assess
from routing.services.weather import WeatherSample

L, M, H, S, N = (RiskLevel.LOW, RiskLevel.MODERATE, RiskLevel.HIGH,
                 RiskLevel.SEVERE, RiskLevel.NO_TRAVEL)


def weather(wind=0.0, rain=0.0, snow=0.0):
    return WeatherSample(datetime(2026, 12, 18, tzinfo=timezone.utc), wind, wind, rain, snow)


class ThresholdTests(SimpleTestCase):
    """Every edge of the risk table, with no load."""

    def check(self, cases, make):
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(assess(make(value), 0).level, expected)

    def test_wind(self):
        self.check([
            (0, L), (24.9, L), (25, M), (34.9, M), (35, H), (44.9, H),
            (45, S), (54.9, S), (55, N), (80, N),
        ], lambda v: weather(wind=v))

    def test_rain(self):
        self.check([
            (0, L), (0.09, L), (0.10, M), (0.24, M), (0.25, H), (0.49, H),
            (0.50, S), (1.00, S), (1.01, N),
        ], lambda v: weather(rain=v))

    def test_snow(self):
        self.check([
            (0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H),
            (2.0, S), (3.0, S), (3.01, N),
        ], lambda v: weather(snow=v))


class LoadRuleTests(SimpleTestCase):
    def check(self, wind, load, expected):
        with self.subTest(wind=wind, load=load):
            self.assertEqual(assess(weather(wind=wind), load).level, expected)

    def test_55_mph_is_no_travel_for_any_load(self):
        self.check(55, 0, N)

    def test_45_to_54_mph_over_30000_lb_is_no_travel(self):
        self.check(45, 30_001, N)
        self.check(54.9, 45_000, N)
        self.check(45, 30_000, S)   # exactly 30,000 is not "over"

    def test_35_to_44_mph_over_40000_lb_is_severe(self):
        self.check(35, 40_001, S)
        self.check(44.9, 40_001, S)
        self.check(35, 40_000, H)   # exactly 40,000 is not "over"

    def test_load_does_not_change_other_wind_bands(self):
        self.check(34.9, 80_000, M)
        self.check(10, 80_000, L)

    def test_load_does_not_change_rain_or_snow(self):
        self.assertEqual(assess(weather(rain=0.3), 80_000).level, H)
        self.assertEqual(assess(weather(snow=1.5), 80_000).level, H)


class CombinedTests(SimpleTestCase):
    def test_worst_condition_wins(self):
        result = assess(weather(wind=30, rain=0.6, snow=0.7), 0)
        self.assertEqual((result.wind, result.rain, result.snow), (M, S, M))
        self.assertEqual(result.level, S)
        self.assertEqual(result.reasons, ['Rain 0.6 in/hr'])

    def test_reasons_name_every_cause_at_the_top_level(self):
        result = assess(weather(wind=40, rain=0.3), 0)
        self.assertEqual(result.reasons, ['Wind 40 mph', 'Rain 0.3 in/hr'])

    def test_reason_mentions_load_when_it_raised_the_level(self):
        result = assess(weather(wind=48), 35_000)
        self.assertEqual(result.reasons, ['Wind 48 mph with a 35,000 lb load'])

    def test_calm_weather_has_no_reasons(self):
        self.assertEqual(assess(weather(wind=5), 40_000).reasons, [])

    def test_missing_weather_gives_none(self):
        self.assertIsNone(assess(None, 10_000))

    def test_negative_load_is_rejected(self):
        with self.assertRaises(ValueError):
            assess(weather(), -1)

    def test_to_dict(self):
        self.assertEqual(assess(weather(wind=60), 0).to_dict(), {
            'level': 'No Travel', 'score': 4, 'wind': 'No Travel', 'rain': 'Low',
            'snow': 'Low', 'reasons': ['Wind 60 mph'],
        })
