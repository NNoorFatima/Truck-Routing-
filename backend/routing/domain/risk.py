"""Rate the weather at a checkpoint using the assessment's risk table and load rules."""

from dataclasses import dataclass
from enum import IntEnum


class RiskLevel(IntEnum):
    # The number doubles as a score: higher is worse.
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self):
        return self.name.replace('_', ' ').title()


# Each band is (bound, level, strict). A value at or above `bound` reaches the level;
# with strict=True it must be above it. Bands are checked from the top down.
# The table's ranges share end points (rain 0.10–0.25, 0.25–0.50), so each range
# starts at its lower number, matching the "Low" column (<0.10 means 0.10 is Moderate).
# "No Travel" for rain and snow says ">", so exactly 1.00 in/hr rain is still Severe.
WIND_BANDS = [
    (55, RiskLevel.NO_TRAVEL, False),
    (45, RiskLevel.SEVERE, False),
    (35, RiskLevel.HIGH, False),
    (25, RiskLevel.MODERATE, False),
]
RAIN_BANDS = [
    (1.00, RiskLevel.NO_TRAVEL, True),
    (0.50, RiskLevel.SEVERE, False),
    (0.25, RiskLevel.HIGH, False),
    (0.10, RiskLevel.MODERATE, False),
]
SNOW_BANDS = [
    (3.0, RiskLevel.NO_TRAVEL, True),
    (2.0, RiskLevel.SEVERE, False),
    (1.0, RiskLevel.HIGH, False),
    (0.5, RiskLevel.MODERATE, False),
]

# Load rules: heavy trucks are rated worse in strong wind.
HEAVY_LOAD_NO_TRAVEL_LB = 30_000   # 45–54 mph wind
HEAVY_LOAD_SEVERE_LB = 40_000      # 35–44 mph wind


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel
    wind: RiskLevel
    rain: RiskLevel
    snow: RiskLevel
    reasons: list   # plain-language causes of the final level

    def to_dict(self):
        return {
            'level': self.level.label,
            'score': int(self.level),
            'wind': self.wind.label,
            'rain': self.rain.label,
            'snow': self.snow.label,
            'reasons': self.reasons,
        }


def assess(weather, load_lb):
    """Rate one checkpoint. Returns None when there is no forecast for it."""
    if weather is None:
        return None
    if load_lb < 0:
        raise ValueError('Load weight cannot be negative.')

    wind_base = _band(weather.wind_mph, WIND_BANDS)
    wind = _apply_load_rules(wind_base, load_lb)
    rain = _band(weather.rain_in_hr, RAIN_BANDS)
    snow = _band(weather.snow_in_hr, SNOW_BANDS)
    level = max(wind, rain, snow)

    reasons = []
    if level > RiskLevel.LOW:
        if wind == level:
            text = f'Wind {weather.wind_mph:g} mph'
            if wind != wind_base:
                text += f' with a {load_lb:,.0f} lb load'
            reasons.append(text)
        if rain == level:
            reasons.append(f'Rain {weather.rain_in_hr:g} in/hr')
        if snow == level:
            reasons.append(f'Snow {weather.snow_in_hr:g} in/hr')

    return RiskAssessment(level=level, wind=wind, rain=rain, snow=snow, reasons=reasons)


def _band(value, bands):
    for bound, level, strict in bands:
        if value > bound or (value == bound and not strict):
            return level
    return RiskLevel.LOW


def _apply_load_rules(wind_level, load_lb):
    # 55+ mph is already No Travel for any load, so only the two middle bands change.
    if wind_level == RiskLevel.SEVERE and load_lb > HEAVY_LOAD_NO_TRAVEL_LB:
        return RiskLevel.NO_TRAVEL
    if wind_level == RiskLevel.HIGH and load_lb > HEAVY_LOAD_SEVERE_LB:
        return RiskLevel.SEVERE
    return wind_level
