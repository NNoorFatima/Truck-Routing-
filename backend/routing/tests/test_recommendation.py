from types import SimpleNamespace

from django.test import SimpleTestCase

from routing.domain.recommendation import RouteScore, recommend, score_route
from routing.domain.risk import RiskLevel

L, M, H, S, N = (RiskLevel.LOW, RiskLevel.MODERATE, RiskLevel.HIGH,
                 RiskLevel.SEVERE, RiskLevel.NO_TRAVEL)


def make_score(index, hours=10, low=100, moderate=0, high=0, severe=0, no_travel=0, unknown=0):
    miles = {L: low, M: moderate, H: high, S: severe, N: no_travel}
    known = sum(miles.values())
    average = sum(level * m for level, m in miles.items()) / known if known else 0
    return RouteScore(index, hours * 3600, miles, unknown, average)


class ScoreRouteTests(SimpleTestCase):
    def test_adds_up_miles_by_level_and_weights_the_average(self):
        route = SimpleNamespace(index=1, duration_seconds=3600)
        checkpoints = [SimpleNamespace(covered_miles=m) for m in (25, 50, 25)]
        risks = [SimpleNamespace(level=L), SimpleNamespace(level=H), SimpleNamespace(level=S)]

        score = score_route(route, checkpoints, risks)

        self.assertEqual(score.miles_by_level[L], 25)
        self.assertEqual(score.miles_by_level[H], 50)
        self.assertEqual(score.miles_by_level[S], 25)
        # (0*25 + 2*50 + 3*25) / 100: longer stretches count for more.
        self.assertEqual(score.average_risk, 1.75)

    def test_missing_forecast_counts_as_unknown_not_low(self):
        route = SimpleNamespace(index=0, duration_seconds=3600)
        checkpoints = [SimpleNamespace(covered_miles=m) for m in (40, 60)]
        score = score_route(route, checkpoints, [SimpleNamespace(level=H), None])

        self.assertEqual(score.unknown_miles, 60)
        self.assertEqual(score.miles_by_level[L], 0)
        self.assertEqual(score.average_risk, 2)  # only the scored road counts


class RecommendTests(SimpleTestCase):
    def test_missing_forecast_never_makes_a_route_look_safest(self):
        # Route 1 is almost all unscored; it must not win on a "perfect" average.
        scored = make_score(0, low=0, moderate=100)
        unscored = make_score(1, low=1, unknown=99)
        result = recommend([scored, unscored])
        self.assertEqual(result.best_index, 0)
        self.assertEqual(result.reasons, ['Beats route 2: fewer miles without a forecast (0 mi vs 99 mi).'])

    def test_known_danger_still_ranks_before_missing_data(self):
        result = recommend([make_score(0, severe=10), make_score(1, unknown=50)])
        self.assertEqual(result.best_index, 1)

    def test_reason_shows_a_decimal_when_whole_miles_would_look_equal(self):
        result = recommend([make_score(0, severe=12.34), make_score(1, severe=12.46)])
        self.assertEqual(result.reasons, ['Beats route 2: fewer severe miles (12.3 mi vs 12.5 mi).'])

    def test_fewest_severe_miles_wins_over_time(self):
        result = recommend([make_score(0, hours=8, severe=20), make_score(1, hours=12, severe=5)])
        self.assertEqual(result.ranking, [1, 0])
        self.assertEqual(result.reasons, ['Beats route 1: fewer severe miles (5 mi vs 20 mi).'])

    def test_high_miles_break_a_severe_tie(self):
        result = recommend([make_score(0, severe=5, high=30), make_score(1, severe=5, high=10)])
        self.assertEqual(result.best_index, 1)
        self.assertIn('fewer high miles', result.reasons[0])

    def test_average_risk_breaks_a_high_tie(self):
        result = recommend([make_score(0, moderate=80), make_score(1, moderate=10)])
        self.assertEqual(result.best_index, 1)
        self.assertIn('lower average risk', result.reasons[0])

    def test_time_breaks_a_full_risk_tie(self):
        result = recommend([make_score(0, hours=11), make_score(1, hours=9), make_score(2, hours=10)])
        self.assertEqual(result.ranking, [1, 2, 0])
        self.assertEqual(result.reasons, [
            'Beats route 3: shorter travel time (9 h 00 min vs 10 h 00 min).',
            'Beats route 1: shorter travel time (9 h 00 min vs 11 h 00 min).',
        ])

    def test_times_that_show_the_same_minute_tie(self):
        # 20 s apart: "8 h 00 min vs 8 h 00 min" would read as nonsense.
        result = recommend([make_score(0, hours=8 + 20 / 3600), make_score(1, hours=8)])
        self.assertEqual(result.reasons, ['Ties with route 2 on every rule.'])

    def test_any_no_travel_ranks_below_routes_without_it(self):
        result = recommend([make_score(0, no_travel=1), make_score(1, severe=200, hours=30)])
        self.assertEqual(result.best_index, 1)
        self.assertEqual(result.reasons, ['Beats route 1: fewer no travel miles (0 mi vs 1 mi).'])

    def test_tiny_float_differences_do_not_decide(self):
        result = recommend([make_score(0, severe=10.00001, hours=9), make_score(1, severe=10, hours=10)])
        self.assertEqual(result.best_index, 0)  # severe miles tie, so time decides

    def test_warns_when_every_route_has_no_travel(self):
        result = recommend([make_score(0, no_travel=5), make_score(1, no_travel=9)])
        self.assertIn('Every route has No Travel conditions. Consider a later departure.',
                      result.warnings)

    def test_warns_about_severe_unknown_and_few_routes(self):
        result = recommend([make_score(0, severe=4, unknown=12)])
        self.assertEqual(result.reasons, ['Only one route was found.'])
        self.assertEqual(len(result.warnings), 3)
        self.assertIn('Only 1 route option was found for this trip.', result.warnings)
        self.assertIn('Only 2 route options were found for this trip.',
                      recommend([make_score(0), make_score(1)]).warnings)

    def test_no_forecast_warning_shows_the_same_miles_as_the_route(self):
        self.assertIn('12.5 mi of the best route had no forecast and were not scored.',
                      recommend([make_score(0, unknown=12.5)]).warnings)
        # Too little to show as a number: no "0 mi" warning.
        self.assertFalse(any('no forecast' in w for w in recommend([make_score(0, unknown=0.04)]).warnings))

    def test_safe_full_set_has_no_warnings(self):
        result = recommend([make_score(i) for i in range(3)])
        self.assertEqual(result.warnings, [])

    def test_exact_tie_on_everything(self):
        result = recommend([make_score(0), make_score(1)])
        self.assertEqual(result.reasons, ['Ties with route 2 on every rule.'])

    def test_explains_the_win_against_each_route(self):
        # Route 0 is fastest but windy; route 2 is calm but slow; route 1 is calm and quicker.
        result = recommend([
            make_score(0, hours=8, low=460, moderate=80),
            make_score(1, hours=8.2, low=525),
            make_score(2, hours=8.5, low=491),
        ])
        self.assertEqual(result.ranking, [1, 2, 0])
        self.assertEqual(result.reasons, [
            'Beats route 3: shorter travel time (8 h 12 min vs 8 h 30 min).',
            'Beats route 1: lower average risk (0.00 vs 0.15).',
        ])
