"""Score each route by its risky miles and pick the best one using the assessment's rules."""

from dataclasses import dataclass

from .risk import RiskLevel

# Rounding before comparing, so tiny float differences don't decide a tie.
MILES_DECIMALS = 1
SCORE_DECIMALS = 2


@dataclass(frozen=True)
class RouteScore:
    route_index: int
    duration_seconds: float
    miles_by_level: dict     # RiskLevel -> miles
    unknown_miles: float     # road with no forecast
    average_risk: float      # 0 (Low) to 4 (No Travel), weighted by miles

    @property
    def no_travel_miles(self):
        return self.miles_by_level[RiskLevel.NO_TRAVEL]

    @property
    def severe_miles(self):
        return self.miles_by_level[RiskLevel.SEVERE]

    @property
    def high_miles(self):
        return self.miles_by_level[RiskLevel.HIGH]

    def sort_key(self):
        # No Travel isn't in the brief's list; it ranks first because it is worse than Severe.
        return (
            round(self.no_travel_miles, MILES_DECIMALS),
            round(self.severe_miles, MILES_DECIMALS),
            round(self.high_miles, MILES_DECIMALS),
            # Not in the brief: without this, a route with no forecast would score as perfectly safe.
            round(self.unknown_miles, MILES_DECIMALS),
            round(self.average_risk, SCORE_DECIMALS),
            # Whole minutes, as shown, so two times that print the same count as a tie.
            round(self.duration_seconds / 60),
        )

    def to_dict(self):
        return {
            'miles_by_level': {
                level.label: round(miles, MILES_DECIMALS)
                for level, miles in self.miles_by_level.items()
            },
            'unknown_miles': round(self.unknown_miles, MILES_DECIMALS),
            'average_risk': round(self.average_risk, SCORE_DECIMALS),
        }


@dataclass(frozen=True)
class Recommendation:
    best_index: int
    ranking: list    # route indexes, best first
    reasons: list    # one line per other route: which rule it lost on
    warnings: list

    def to_dict(self):
        return {
            'best_route_index': self.best_index,
            'ranking': self.ranking,
            'reasons': self.reasons,
            'warnings': self.warnings,
        }


def score_route(route, checkpoints, assessments):
    """Add up how many miles of the route fall in each risk level."""
    miles = {level: 0.0 for level in RiskLevel}
    unknown = 0.0
    for checkpoint, risk in zip(checkpoints, assessments):
        if risk is None:
            unknown += checkpoint.covered_miles
        else:
            miles[risk.level] += checkpoint.covered_miles

    known = sum(miles.values())
    average = sum(level * m for level, m in miles.items()) / known if known else 0.0
    return RouteScore(
        route_index=route.index,
        duration_seconds=route.duration_seconds,
        miles_by_level=miles,
        unknown_miles=unknown,
        average_risk=average,
    )


def recommend(scores):
    """Rank routes by the rules, in order, and explain why the winner won."""
    ranked = sorted(scores, key=RouteScore.sort_key)
    best = ranked[0]
    return Recommendation(
        best_index=best.route_index,
        ranking=[s.route_index for s in ranked],
        reasons=_reasons(best, ranked[1:]),
        warnings=_warnings(best, len(scores)),
    )


# Each rule, in the order of sort_key: how to describe it and how to show a route's value.
# The value is taken from the sort key and shown with as many decimals as were compared.
RULES = [
    ('Fewer No Travel miles', lambda v: _miles(v)),
    ('Fewer Severe miles', lambda v: _miles(v)),
    ('Fewer High miles', lambda v: _miles(v)),
    ('Fewer miles without a forecast', lambda v: _miles(v)),
    ('Lower average risk', lambda v: f'{v:.2f}'),
    ('Shorter travel time', lambda v: _hours_minutes(v)),
]


def _miles(value):
    # Whole miles read best; keep the decimal only when it is what tells two routes apart.
    return f'{value:.0f} mi' if value == round(value) else f'{value:.1f} mi'


def _reasons(best, others):
    """For each other route, name the first rule where the best route beats it."""
    if not others:
        return ['Only one route was found.']

    reasons = []
    for other in others:
        for (text, show), a, b in zip(RULES, best.sort_key(), other.sort_key()):
            if a != b:
                reasons.append(f'Beats route {other.route_index + 1}: '
                               f'{text.lower()} ({show(a)} vs {show(b)}).')
                break
        else:
            reasons.append(f'Ties with route {other.route_index + 1} on every rule.')
    return reasons


def _hours_minutes(total_minutes):
    hours, minutes = divmod(total_minutes, 60)
    return f'{hours} h {minutes:02d} min'


def _warnings(best, route_count):
    warnings = []
    if best.no_travel_miles > 0:
        warnings.append(
            'Every route has No Travel conditions. Consider a later departure.')
    elif best.severe_miles > 0:
        warnings.append('The best route still has Severe conditions. Drive with care.')
    unknown = round(best.unknown_miles, MILES_DECIMALS)
    if unknown > 0:
        warnings.append(
            f'{_miles(unknown)} of the best route had no forecast and were not scored.')
    if route_count < 3:
        options = 'route option was' if route_count == 1 else 'route options were'
        warnings.append(f'Only {route_count} {options} found for this trip.')
    return warnings
