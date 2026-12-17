# Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route based on **weather**, **load weight**, and **travel time**.

## Features (planned)

- Enter origin, destination, departure date/time, and load weight
- Generate 3 route options via a third-party routing API
- Sample weather every 10 / 25 / 50 miles using the truck's ETA at each checkpoint
- Classify checkpoint risk (wind / rain / snow thresholds + load rules)
- Recommend the best route: fewest Severe miles → fewest High miles → lowest average risk → shortest time
- Map with all routes, checkpoints, risk levels, ETAs, and summaries
- Weather heatmap along the trip corridor with a 0–48 hour forecast slider

## Structure

```
backend/   Django API (routing, weather sampling, risk & recommendation)
frontend/  React app (form, map, heatmap, route comparison)
```

## Setup

**Backend** (Python 3.11+)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py migrate
python manage.py runserver     # http://localhost:8000/api/health/
```

**Frontend** (Node 20+)

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```
