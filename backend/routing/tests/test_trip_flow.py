"""
Whole-chain test: routes -> checkpoints -> weather -> risk -> recommendation,
through the real endpoint, with the two outside services faked.
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from django.core.cache import cache
from django.test import SimpleTestCase

# Three routes from (30, -97) to (32, -97), each bowing out through a different longitude.
# The middle part of each route has its own weather.
ROUTES = {
    #  name: (middle longitude, hours, wind mph in the middle)
    'windy':  (-97.0, 2.0, 48),   # fastest, but strong wind
    'calm':   (-96.0, 3.0, 5),    # slowest, calm
    'breezy': (-98.0, 2.5, 30),   # Moderate wind
}
# Departure must be in the allowed window, so it is set relative to now (on the hour, UTC).
DEPART_AT = (datetime.now(timezone.utc) + timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
DEPART = DEPART_AT.isoformat()


def encode_polyline(points, precision=6):
    """Encode points the way Valhalla does, so the real decoder is exercised."""
    factor = 10 ** precision
    out, prev_lat, prev_lon = [], 0, 0
    for lat, lon in points:
        lat_i, lon_i = round(lat * factor), round(lon * factor)
        for delta in (lat_i - prev_lat, lon_i - prev_lon):
            value = ~(delta << 1) if delta < 0 else delta << 1
            while value >= 0x20:
                out.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            out.append(chr(value + 63))
        prev_lat, prev_lon = lat_i, lon_i
    return ''.join(out)


def fake_trip(mid_lon, hours):
    # Start, bend out to the middle longitude, come back, end. Points every 0.1 degree.
    lats = [30 + i / 10 for i in range(21)]
    lons = [-97.0 if lat in (30.0, 32.0) else mid_lon for lat in lats]
    points = list(zip(lats, lons))
    seconds = hours * 3600
    return {
        'summary': {'time': seconds, 'length': 0},  # length filled in below
        'legs': [{
            'shape': encode_polyline(points),
            'maneuvers': [
                {'begin_shape_index': 0, 'end_shape_index': len(points) - 1, 'time': seconds},
                {'begin_shape_index': len(points) - 1, 'end_shape_index': len(points) - 1, 'time': 0},
            ],
        }],
        '_points': points,
    }


def valhalla_response():
    from routing.domain.geo import haversine_miles
    trips = []
    for mid_lon, hours, _ in ROUTES.values():
        trip = fake_trip(mid_lon, hours)
        pts = trip.pop('_points')
        trip['summary']['length'] = sum(haversine_miles(a, b) for a, b in zip(pts, pts[1:]))
        trips.append(trip)
    data = {'trip': trips[0], 'alternates': [{'trip': t} for t in trips[1:]]}
    return Mock(status_code=200, ok=True, json=Mock(return_value=data))


def wind_for(lat, lon):
    for mid_lon, _, wind in ROUTES.values():
        # Routes are 1 degree apart, so a 0.15 degree band never overlaps another route.
        if abs(lon - mid_lon) < 0.15 and 30.4 <= lat <= 31.6:
            return wind
    return 5


def open_meteo_response(url, params, timeout):
    lats = [float(x) for x in params['latitude'].split(',')]
    lons = [float(x) for x in params['longitude'].split(',')]
    start = datetime.fromisoformat(params['start_hour'])
    end = datetime.fromisoformat(params['end_hour'])
    hours = int((end - start).total_seconds() // 3600) + 1
    times = [(start + timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M') for h in range(hours)]

    items = []
    for lat, lon in zip(lats, lons):
        wind = wind_for(lat, lon)
        items.append({'hourly': {
            'time': times,
            'wind_speed_10m': [wind] * hours,
            'wind_gusts_10m': [wind + 10] * hours,
            'rain': [0.0] * hours,
            'showers': [0.0] * hours,
            'snowfall': [0.0] * hours,
        }})
    data = items if len(items) > 1 else items[0]
    return Mock(status_code=200, ok=True, json=Mock(return_value=data))


@patch('routing.services.weather.requests.get', side_effect=open_meteo_response)
@patch('routing.services.routing.requests.post', return_value=valhalla_response())
class TripFlowTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def post(self, url, **changes):
        body = {
            'origin': {'lat': 30, 'lon': -97, 'label': 'South'},
            'destination': {'lat': 32, 'lon': -97, 'label': 'North'},
            'departure': DEPART, 'load_lb': 0, 'interval_miles': 10, **changes,
        }
        return self.client.post(url, body, content_type='application/json')

    def plan(self, load, interval=10):
        response = self.post('/api/trips/plan/', load_lb=load, interval_miles=interval)
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        # Routes come back fastest first: windy (0), breezy (1), calm (2).
        self.assertEqual([r['duration_hours'] for r in data['routes']], [2.0, 2.5, 3.0])
        return data

    def test_light_load_windy_route_is_severe_and_loses(self, *_):
        data = self.plan(load=10_000)
        windy, breezy, calm = data['routes']

        self.assertGreater(windy['miles_by_level']['Severe'], 0)
        self.assertEqual(windy['miles_by_level']['No Travel'], 0)
        self.assertGreater(breezy['miles_by_level']['Moderate'], 0)
        self.assertEqual(calm['average_risk'], 0)

        rec = data['recommendation']
        self.assertEqual(rec['ranking'], [2, 1, 0])  # calm, breezy, windy
        self.assertEqual(rec['reasons'][0].split(':')[0], 'Beats route 1')
        self.assertIn('lower average risk', rec['reasons'][0])
        self.assertIn('fewer severe miles', rec['reasons'][1])
        self.assertEqual(rec['warnings'], [])

    def test_heavy_load_turns_48_mph_into_no_travel(self, *_):
        data = self.plan(load=35_000)
        windy = data['routes'][0]
        self.assertGreater(windy['miles_by_level']['No Travel'], 0)
        self.assertEqual(windy['miles_by_level']['Severe'], 0)

        risky = [c for c in windy['checkpoints'] if c['risk']['level'] == 'No Travel']
        self.assertEqual(risky[0]['risk']['reasons'], ['Wind 48 mph with a 35,000 lb load'])
        self.assertEqual(data['recommendation']['best_route_index'], 2)
        self.assertIn('fewer no travel miles', data['recommendation']['reasons'][1])

    def test_checkpoints_are_consistent_on_every_route(self, *_):
        for interval in (10, 25, 50):
            data = self.plan(load=0, interval=interval)
            for route in data['routes']:
                cps = route['checkpoints']
                with self.subTest(interval=interval, route=route['index']):
                    # Start at mile 0, end at the full distance, spaced by the interval.
                    self.assertEqual(cps[0]['mile'], 0)
                    self.assertAlmostEqual(cps[-1]['mile'], route['distance_miles'], delta=0.1)
                    self.assertEqual(cps[1]['mile'], interval)
                    # Coverage adds up to the route, and so do the risk miles.
                    covered = sum(c['covers_to_mile'] - c['covers_from_mile'] for c in cps)
                    self.assertAlmostEqual(covered, route['distance_miles'], delta=0.5)
                    self.assertAlmostEqual(
                        sum(route['miles_by_level'].values()), route['distance_miles'], delta=0.5)
                    # ETAs start at departure, only move forward, and end at arrival.
                    etas = [datetime.fromisoformat(c['eta']) for c in cps]
                    self.assertEqual(etas[0], datetime.fromisoformat(DEPART))
                    self.assertEqual(etas, sorted(etas))
                    trip_hours = (etas[-1] - etas[0]).total_seconds() / 3600
                    self.assertAlmostEqual(trip_hours, route['duration_hours'], delta=0.01)
                    # Every checkpoint got weather and a rating.
                    self.assertTrue(all(c['weather'] and c['risk'] for c in cps))

    def test_outside_services_are_called_once_per_trip(self, mock_post, mock_get):
        self.plan(load=0)
        self.plan(load=40_000)  # same trip, different load: both lookups come from cache
        self.assertEqual(mock_post.call_count, 1)
        self.assertEqual(mock_get.call_count, 1)

    def test_heatmap_shows_the_windy_band_with_load_rules(self, *_):
        # 20 past the hour in Central time: the heatmap should start on the UTC hour.
        local = (DEPART_AT + timedelta(minutes=20)).astimezone(timezone(timedelta(hours=-6)))
        response = self.post('/api/trips/heatmap/', load_lb=35_000, departure=local.isoformat())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()

        # 49 hourly frames (0 to 48), each with one value per cell.
        self.assertEqual(data['start'], DEPART)
        cells = data['cells']
        self.assertGreater(len(cells), 10)
        for field in ('risk', 'wind_mph', 'rain_in_hr', 'snow_in_hr'):
            self.assertEqual(len(data[field]), 49)
            self.assertTrue(all(len(frame) == len(cells) for frame in data[field]))

        # Cells on the windy route's middle are No Travel for 35,000 lb; elsewhere Low.
        frame = data['risk'][0]
        windy = [r for (lat, lon), r in zip(cells, frame) if wind_for(lat, lon) == 48]
        calm = [r for (lat, lon), r in zip(cells, frame) if wind_for(lat, lon) == 5]
        self.assertTrue(windy and all(r == 4 for r in windy))
        self.assertTrue(calm and all(r == 0 for r in calm))

    def test_heatmap_rejects_bad_input_like_plan_does(self, *_):
        response = self.post('/api/trips/heatmap/', load_lb=-1)
        self.assertEqual(response.status_code, 400)
        self.assertIn('load_lb', response.json()['fields'])

    def test_plan_marks_the_recommended_route_and_sends_map_lines(self, *_):
        data = self.plan(load=35_000)
        self.assertEqual([r['recommended'] for r in data['routes']], [False, False, True])
        self.assertEqual(data['trip']['origin']['label'], 'South')
        windy, _, calm = data['routes']
        self.assertEqual(windy['worst_level'], 'No Travel')
        self.assertEqual(calm['worst_level'], 'Low')
        for route in data['routes']:
            line = route['geometry']
            self.assertEqual(line[0], [30.0, -97.0])
            self.assertEqual(line[-1], [32.0, -97.0])
            self.assertEqual(route['arrival'], route['checkpoints'][-1]['eta'])
