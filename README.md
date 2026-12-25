# Weather-Aware Truck Routing

A web app that helps a truck driver pick the safest route. You enter where you start, where you are going, when you leave and how heavy the load is. The app finds up to 3 truck routes and checks the forecast along each one **for the time the truck will actually be there**. It rates the risk at every checkpoint and recommends one route, explaining why.

Built with **React + TypeScript** (Vite, MapLibre GL) and **Django REST Framework**. It uses free, keyless map, routing and weather services, so it runs with no API keys.

**Live demo:** https://truck-routing-pied.vercel.app (API: https://truck-routing-api-two.vercel.app/api/health/)

## What it does

- **Plan a trip:** search places worldwide, pick a departure time (within the next 7 days), enter the load (0–80,000 lb) and pick a checkpoint spacing of 10, 25 or 50 miles.
- **3 route options** from a truck routing engine, fastest first.
- **Checkpoints** at the start, every 10 / 25 / 50 miles, and at the destination, each with its ETA.
- **Weather at each checkpoint's ETA:** wind speed, rain and snow from an hourly forecast.
- **Risk level** for each checkpoint (Low → No Travel), using the rules below.
- **Recommendation** using the brief's order, with a plain reason for each other route ("Beats route 2: fewer severe miles (12 mi vs 30 mi).") and warnings, e.g. No Travel stretches.
- **Map:** every route is drawn, and the chosen one is coloured by risk. Click a checkpoint to see its ETA, weather and risk. Hovering a route card highlights that route.
- **Weather heatmap** around the routes, showing risk, wind, rain or snow, with a **0–48 hour slider**, a play button, an arrival mark and a truck marker showing where the truck is at that hour.
- **Plain error messages** for every failure (no route found, a service is busy, offline, bad input), with "Try again" where it helps.

## Risk rules

A checkpoint takes the **worst** level across wind, rain and snow.

| Condition    | Low    | Moderate  | High      | Severe    | No Travel |
|--------------|--------|-----------|-----------|-----------|-----------|
| Wind (mph)   | <25    | 25–34     | 35–44     | 45–54     | ≥55       |
| Rain (in/hr) | <0.10  | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00     |
| Snow (in/hr) | <0.5   | 0.5–1.0   | 1.0–2.0   | 2.0–3.0   | >3.0      |

Load rules raise the level:

- Wind 45–54 mph and load over 30,000 lb → **No Travel**
- Wind 35–44 mph and load over 40,000 lb → **Severe**
- Wind ≥55 mph is No Travel for any load

**Recommendation order:** each rule is used only to break a tie in the one before it.

1. Fewest No Travel miles (No Travel is worse than Severe)
2. Fewest Severe miles
3. Fewest High miles
4. Fewest miles without a forecast (see the notes below)
5. Lowest average risk, weighted by miles
6. Shortest travel time

## How it works

1. **Routes:** the backend asks [Valhalla](https://valhalla.github.io/valhalla/) (public OpenStreetMap server, `truck` costing) for a route plus alternatives. Valhalla sometimes returns fewer than 3, so the app then searches once more with less weight on highways and adds routes that are clearly different (more than 2% apart in length). It keeps up to 3, and says so if it still finds fewer.
2. **Checkpoints and ETAs:** Valhalla gives a time for every maneuver. That time is spread over the road points of each maneuver, so a checkpoint's ETA reflects slow city streets and fast highways, not an average speed. Each checkpoint stands for the road halfway back to the previous one and halfway on to the next. Together they cover the route exactly once, which is how "miles at each level" are counted.
3. **Weather:** [Open-Meteo](https://open-meteo.com/) hourly forecasts. All checkpoints of all routes go out in batched requests (100 places each). Places are rounded to about 1 km so nearby points share one forecast.
   - **Wind** uses the forecast hour nearest the ETA.
   - **Rain and snow** are totals for the hour *ending* at each timestamp, so the app uses the hour the truck is driving through.
   - **Rain** = steady rain + showers.
   - **Snow** is the depth of fresh snow in inches, which is what the table's in/hr means.
4. **Risk and recommendation:** pure Python in `routing/domain/`, with no HTTP and no Django, so the rules are easy to test.
5. **Heatmap:** a grid of cells covering 30 miles either side of every route (at most 250 cells; long trips get bigger cells). The backend returns 49 hourly frames (hour 0 to 48) for every cell. The frontend draws the grid once and changes each cell's colour with MapLibre *feature state*, so moving the slider only updates numbers and doesn't redraw shapes. That keeps the slider and playback smooth.
6. **Caching** (in memory): places for 24 h, routes and shapes for 1 h, forecasts for 30 min. A repeated trip is fast and stays well inside the free usage limits.
   If the weather service hits its per-minute limit early in a lookup, the server waits 5 seconds and tries once more (at most once per lookup, so waits never stack up). If it still refuses, the user sees a plain "busy, try again" message with a Try again button. Forecasts already fetched stay cached, so trying again picks up where it stopped.

### Error handling

Every failure ends in a plain message the driver can act on, never a crash or a raw error code. The backend turns each outside service's problem into one sentence (and logs the service's exact reply); the frontend shows it, with a **Try again** button when waiting can help.

| What goes wrong | What the driver sees | Try again? |
|---|---|---|
| A form field is missing or wrong | A message under that field, e.g. "Enter the load in pounds." | no, fix the field |
| Place search (Photon) is down | "Place search is unavailable right now." in the suggestion list | yes |
| Place search is busy (rate limited) | "Place search is busy right now. Please wait a moment and try again." | yes |
| Our backend is down or restarting | "The app's server isn't responding. It may be restarting…" | yes |
| No internet connection | "Can't reach the server. Check your connection and try again." | yes |
| Routing (Valhalla) is down, or sends a reply the app can't read | "Route search is unavailable right now." | yes |
| Routing is busy (rate limited) | "The route service is busy right now…" | yes |
| No road connects the places | "No truck route connects these places. Try points on or near a road." | no |
| Trip longer than Valhalla allows | "This trip is too long for the route service (about 930 miles…)" | no |
| Weather (Open-Meteo) hits its per-minute limit | retried once automatically; if it still refuses: "The weather service is busy… try again in a minute." | yes |
| Weather hits its hourly or daily limit | a message saying when to try again | yes |
| Weather is down or sends a reply the app can't read | "Weather forecast is unavailable right now." | yes |
| The heatmap fails | the routes and recommendation still show; only the weather layer reports the problem | yes |
| An unexpected bug on the server | "Something went wrong on our side. Please try again." (details go to the server log) | yes |

Busy services answer **503** and other service failures **502** (see [API](#api)). Each case has a backend test with the service mocked.

### Assumptions and edge cases

- **Shared boundaries in the table:** each range starts at its lower number, so 25 mph is Moderate and 0.10 in/hr is Moderate. For rain and snow, "No Travel" says ">", so exactly 1.00 in/hr rain or 3.0 in/hr snow is Severe.
- **Load rules use "over":** exactly 30,000 lb or 40,000 lb is not raised.
- **Wind means sustained wind** (10 m wind speed), because the table gives sustained-wind numbers. Gusts are shown in each checkpoint's details but don't change the risk.
- **No rest stops in ETAs:** the truck is assumed to drive without the breaks US hours-of-service rules require. On trips over about 8 hours of driving, real ETAs would be later.
- **Missing forecasts:** if the forecast has no wind, rain or snow value for a checkpoint, the checkpoint shows "No data" and its miles are not counted as safe. They rank after real Severe and High miles, so a route can't win just because its weather is unknown.
- **Time zones:** the browser sends the departure with its UTC offset (e.g. `2026-12-20T08:00:00-06:00`). The server refuses a time without a zone instead of guessing. Weather is matched in UTC, and times are shown in the user's local zone.
- **Departure window:** from 1 hour ago (so "leave now" still works after filling in the form) up to 7 days ahead, which is about as far as the forecast reaches.
- **Long trips:** the public Valhalla server refuses trips longer than about 930 miles in a straight line. The app says so plainly.

## Project layout

```
backend/                  Django API
  config/                 settings, root urls
  routing/
    views.py              thin API views
    serializers.py        input checks (time zone, departure window, load, interval)
    services/             outside APIs: geocoding (Photon), routing (Valhalla), weather (Open-Meteo)
    domain/               pure logic: checkpoints, risk, recommendation, heatmap grid
    tests/
frontend/                 React + TypeScript (Vite)
  src/api/                backend calls and error handling
  src/components/         error banner, error boundary
  src/features/
    trip-form/            place search and trip form
    map/                  MapLibre map, route lines, checkpoints, popups
    heatmap/              heatmap data, slider and playback
    routes/               route cards, recommendation, checkpoint list
  src/hooks/  src/types/  src/utils/
```

## Run it locally

You need **Python 3.11+** and **Node 20+**.

**Backend** (http://localhost:8000):

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py runserver
```

**Frontend** (http://localhost:5173), in a second terminal:

```bash
cd frontend
npm install
npm run dev
```

During development Vite forwards `/api` to the backend, so no extra setup is needed. Open http://localhost:5173.

### Settings

`backend/.env` (all optional; see `.env.example`):

| Name | What it does | Default |
|---|---|---|
| `DJANGO_SECRET_KEY` | Django secret; set a real one in production | dev-only value |
| `DJANGO_DEBUG` | `true` / `false` | `true` |
| `DJANGO_ALLOWED_HOSTS` | comma-separated host names | `localhost,127.0.0.1` |
| `CORS_ALLOWED_ORIGINS` | frontend address(es) allowed to call the API | `http://localhost:5173` |
| `GEOCODING_BBOX` | limit place search to an area, `min lon,min lat,max lon,max lat` | empty (whole world) |
| `VALHALLA_URL` | routing server | public OpenStreetMap server |
| `OPEN_METEO_URL` | weather server | public Open-Meteo |

`frontend/.env`: `VITE_API_URL` is the backend address for a deployed build. Leave it empty in development.

## Deployment

Both parts run on Vercel's free plan, as two projects from this repo:

- **Backend:** root directory `backend`, Django preset. Set `DJANGO_DEBUG=false`, a real `DJANGO_SECRET_KEY`, and `CORS_ALLOWED_ORIGINS` to the frontend address. Vercel's own host names are added to `ALLOWED_HOSTS` automatically; CORS still needs the frontend address.
- **Frontend:** root directory `frontend`, Vite preset. Set `VITE_API_URL` to the backend address. It is read at build time, so redeploy after changing it.

On Vercel each server instance keeps its own in-memory cache, and it is emptied when the instance restarts, so repeated trips are only sometimes served from the cache.

`render.yaml` and `backend/Dockerfile` also work for Render or any container host. On Render's free plan, though, the weather service often refuses requests: its free daily limit is per IP address, and Render's free servers share theirs.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health/` | health check |
| GET | `/api/geocode/?q=Dallas` | place search (2–200 characters) |
| POST | `/api/trips/plan/` | routes, checkpoints with weather and risk, and the recommendation |
| POST | `/api/trips/heatmap/` | heatmap grid with 49 hourly frames of risk, wind, rain and snow |

Both trip endpoints take the same body:

```json
{
  "origin":      { "lat": 32.7767, "lon": -96.797, "label": "Dallas, TX" },
  "destination": { "lat": 35.4676, "lon": -97.5164, "label": "Oklahoma City, OK" },
  "departure":   "2026-12-20T08:00:00-06:00",
  "load_lb":     42000,
  "interval_miles": 25
}
```

Errors come back as `{ "error": "plain message" }`:

- **400** bad input; also has `"fields"`, with a message for each wrong field
- **422** no truck route
- **502** a place search, routing or weather service failed or sent a reply the app can't read
- **503** one of those services is busy (it hit its free usage limit); waiting a minute and trying again helps

## Tests

```bash
cd backend && python manage.py test routing     # 157 tests
cd frontend && npm test                          # 183 tests
cd frontend && npx tsc -b && npm run lint && npm run build
```

- **Backend tests** cover every risk boundary and load rule, the recommendation tie-breaks, checkpoint placement and ETAs, weather hour matching, caching, input checks and the API views. Outside services are mocked.
- **Frontend tests** cover the form, place search (including late replies), the API client's error messages, the map (with a fake MapLibre), the heatmap and slider, the route cards and the whole app flow.

## Third-party services

**Online services** (free, no key needed; please respect their usage policies):

- [Photon](https://photon.komoot.io/) by Komoot: place search
- [Valhalla](https://valhalla1.openstreetmap.de/) public server: truck routing, using OpenStreetMap data
- [Open-Meteo](https://open-meteo.com/): hourly weather forecasts. Free for non-commercial use under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the app credits it as "Weather data by Open-Meteo.com" in the map's corner.
- [OpenFreeMap](https://openfreemap.org/): map tiles and style. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the ODbL, tiles © OpenMapTiles; both are credited in the map's corner.
- [Vercel](https://vercel.com/): hosting for the frontend and the backend (free plan)

**Backend libraries** (`backend/requirements.txt`):

- [Django](https://www.djangoproject.com/) and [Django REST Framework](https://www.django-rest-framework.org/): the API
- [django-cors-headers](https://github.com/adamchainz/django-cors-headers): lets the frontend call the API from another address
- [Requests](https://requests.readthedocs.io/): calls to the online services
- [python-dotenv](https://github.com/theskumar/python-dotenv): reads settings from `.env`
- [Gunicorn](https://gunicorn.org/): web server for container hosts (Render, Docker)

**Frontend libraries** (`frontend/package.json`):

- [React](https://react.dev/) and [TypeScript](https://www.typescriptlang.org/): the user interface
- [MapLibre GL JS](https://maplibre.org/): the map, route lines and heatmap
- [Vite](https://vite.dev/): development server and build
- [Vitest](https://vitest.dev/), [React Testing Library](https://testing-library.com/) and [jsdom](https://github.com/jsdom/jsdom): tests
- [Oxlint](https://oxc.rs/): linting
