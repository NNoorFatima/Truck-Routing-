"""Hourly weather forecasts from the free Open-Meteo API (no key needed)."""

import logging
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone

import requests
from django.conf import settings
from django.core.cache import cache

from . import ProviderError

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 20
CACHE_SECONDS = 30 * 60   # forecasts update about every hour
BATCH_SIZE = 100          # locations per request, keeps the URL a safe length
# After the per-minute limit, wait once and try again, but only early in a lookup:
# later waits would stack up and keep the user waiting too long.
RETRY_WAIT_SECONDS = 5
RETRY_WITHIN_SECONDS = 10
COORD_DECIMALS = 2        # about 1 km; nearby points share one forecast
HOURLY_FIELDS = ['wind_speed_10m', 'wind_gusts_10m', 'rain', 'showers', 'snowfall']
# Risk needs only these. Gusts and showers are extras, so a gap in them must not hide the hour.
REQUIRED_FIELDS = ['wind_speed_10m', 'rain', 'snowfall']


UNAVAILABLE = 'Weather forecast is unavailable right now.'


class WeatherError(ProviderError):
    """The weather provider could not be reached or refused the request."""


@dataclass(frozen=True)
class WeatherSample:
    time: datetime        # the forecast hour used
    wind_mph: float
    gust_mph: float
    rain_in_hr: float     # steady rain + showers
    snow_in_hr: float

    def to_dict(self):
        data = asdict(self)
        data['time'] = self.time.isoformat()
        return data


def weather_at(stops):
    """
    Get the forecast for each (lat, lon, when) stop, in the same order.
    A stop gets None when the forecast has no data for that hour.
    """
    if not stops:
        return []

    hours = [_floor_hour(when) for _, _, when in stops]
    # One extra hour each side: rain is reported for the hour *ending* at a timestamp.
    start = min(hours)
    end = max(hours) + timedelta(hours=1)

    locations = sorted({_round(lat, lon) for lat, lon, _ in stops})
    forecasts = _hourly_forecasts(locations, start, end)

    return [
        _sample(forecasts.get(_round(lat, lon)), when)
        for lat, lon, when in stops
    ]


def hourly_weather(locations, start, hours):
    """
    Get the forecast for each (lat, lon) at every hour from `start` to `start + hours`.
    Returns one list per location, each with hours + 1 samples (None where data is missing).
    """
    start = _floor_hour(start)
    # One extra hour: the last hour's rain is reported at the hour after it.
    end = start + timedelta(hours=hours + 1)
    rounded = [_round(lat, lon) for lat, lon in locations]
    forecasts = _hourly_forecasts(sorted(set(rounded)), start, end)

    steps = [start + timedelta(hours=h) for h in range(hours + 1)]
    return [[_sample(forecasts.get(loc), when) for when in steps] for loc in rounded]


def _sample(forecast, when):
    if forecast is None:
        return None
    when = when.astimezone(timezone.utc)

    # Wind is a reading at the timestamp, so use the nearest hour.
    nearest = _floor_hour(when + timedelta(minutes=30))
    # Rain and snow are totals for the hour ending at the timestamp,
    # so the hour the truck is driving through is the next one on the clock.
    ending = _floor_hour(when) + timedelta(hours=1)

    wind = forecast.get(nearest)
    precip = forecast.get(ending)
    if wind is None or precip is None:
        return None

    return WeatherSample(
        time=nearest,
        wind_mph=wind['wind_speed_10m'],
        gust_mph=wind['wind_gusts_10m'] if wind['wind_gusts_10m'] is not None else wind['wind_speed_10m'],
        rain_in_hr=round(precip['rain'] + (precip['showers'] or 0), 3),
        snow_in_hr=precip['snowfall'],
    )


def _hourly_forecasts(locations, start, end):
    """Return {(lat, lon): {hour: {field: value}}}, using the cache where possible."""
    # Fetch whole UTC days so trips leaving at different hours share cached data.
    start = start.replace(hour=0)
    if end.hour or end.minute:
        end = end.replace(hour=0) + timedelta(days=1)
    result = {}
    missing = []
    for loc in locations:
        cached = cache.get(_cache_key(loc, start, end))
        if cached is None:
            missing.append(loc)
        else:
            result[loc] = cached

    # One retry for the whole lookup, not one per batch. Batches already fetched are
    # cached, so the user's "Try again" picks up where this stopped.
    retry = {'left': True, 'started': time.monotonic()}
    for i in range(0, len(missing), BATCH_SIZE):
        batch = missing[i:i + BATCH_SIZE]
        forecasts = _fetch(batch, start, end, retry)
        if len(forecasts) != len(batch):
            logger.warning('Open-Meteo sent %s forecasts for %s places', len(forecasts), len(batch))
            raise WeatherError(UNAVAILABLE)
        for loc, forecast in zip(batch, forecasts):
            cache.set(_cache_key(loc, start, end), forecast, CACHE_SECONDS)
            result[loc] = forecast
    return result


def _fetch(locations, start, end, retry):
    params = {
        'latitude': ','.join(str(lat) for lat, _ in locations),
        'longitude': ','.join(str(lon) for _, lon in locations),
        'hourly': ','.join(HOURLY_FIELDS),
        'wind_speed_unit': 'mph',
        'precipitation_unit': 'inch',  # also turns snowfall into inches
        'timezone': 'GMT',
        'start_hour': start.strftime('%Y-%m-%dT%H:%M'),
        'end_hour': end.strftime('%Y-%m-%dT%H:%M'),
    }
    response, data = _get(params)
    if (_minute_limit(data) and retry['left']
            and time.monotonic() - retry['started'] < RETRY_WITHIN_SECONDS):
        retry['left'] = False
        logger.warning('Open-Meteo per-minute limit hit; retrying in %s s', RETRY_WAIT_SECONDS)
        time.sleep(RETRY_WAIT_SECONDS)
        response, data = _get(params)

    # The user sees a plain message; the server log keeps the provider's exact words.
    if isinstance(data, dict) and data.get('error'):
        reason = str(data.get('reason', ''))
        logger.warning('Open-Meteo refused (HTTP %s): %s', response.status_code, reason)
        raise WeatherError(_plain_reason(reason), busy=LIMIT_WORD in reason.lower())
    if response.status_code == 429:
        logger.warning('Open-Meteo rate limit (HTTP 429): %.300s', response.text)
        raise WeatherError(_plain_reason(LIMIT_WORD), busy=True)
    if not response.ok or data is None:
        logger.warning('Open-Meteo failed (HTTP %s): %.300s', response.status_code, response.text)
        raise WeatherError(UNAVAILABLE)

    # One location comes back as an object, several as a list.
    items = data if isinstance(data, list) else [data]
    try:
        return [_by_hour(item['hourly']) for item in items]
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        # A reply in an unexpected shape: say the forecast is unavailable instead of crashing.
        logger.warning('Open-Meteo reply not understood: %r', exc)
        raise WeatherError(UNAVAILABLE) from exc


def _get(params):
    """The reply and its JSON body (None when the body is not JSON, e.g. an HTML error page)."""
    try:
        response = requests.get(settings.OPEN_METEO_URL, params=params, timeout=TIMEOUT_SECONDS)
    except requests.Timeout as exc:
        logger.warning('Open-Meteo timed out: %r', exc)
        raise WeatherError('The weather service took too long to answer. Please try again.') from exc
    except requests.RequestException as exc:
        logger.warning('Open-Meteo request failed: %r', exc)
        raise WeatherError(UNAVAILABLE) from exc
    try:
        return response, response.json()
    except ValueError:
        return response, None


def _minute_limit(data):
    # Only the per-minute limit is worth a quick retry; hourly and daily limits won't clear in seconds.
    return isinstance(data, dict) and bool(data.get('error')) and MINUTE_LIMIT_WORD in str(data.get('reason', '')).lower()


def _by_hour(hourly):
    """Turn Open-Meteo's column lists into {hour: {field: value}}, skipping empty hours."""
    table = {}
    for i, stamp in enumerate(hourly['time']):
        row = {field: hourly[field][i] for field in HOURLY_FIELDS}
        if any(row[field] is None for field in REQUIRED_FIELDS):
            continue
        hour = datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc)
        table[hour] = row
    return table


def _round(lat, lon):
    return round(lat, COORD_DECIMALS), round(lon, COORD_DECIMALS)


def _floor_hour(when):
    return when.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def _cache_key(loc, start, end):
    return f'wx:{loc[0]}:{loc[1]}:{start:%Y%m%d%H}:{end:%Y%m%d%H}'


# Words in Open-Meteo's refusal reasons, e.g. "Minutely API request limit exceeded."
LIMIT_WORD = 'limit'
MINUTE_LIMIT_WORD = 'minutely'


def _plain_reason(reason):
    """Open-Meteo's error reason in words a driver understands."""
    text = reason.lower()
    if LIMIT_WORD in text:
        # e.g. "Minutely API request limit exceeded. Please try again in one minute."
        if 'daily' in text:
            return "The weather service's free daily limit has been reached. Please try again later."
        if 'hourly' in text:
            return 'The weather service is busy (free hourly limit reached). Please try again in an hour.'
        return 'The weather service is busy (free usage limit reached). Please try again in a minute.'
    if 'start_hour' in text or 'end_hour' in text:
        # e.g. "Parameter 'start_hour' is out of allowed range ..."
        return 'No weather forecast is available for this departure time. Try a departure within the next 7 days.'
    return UNAVAILABLE
