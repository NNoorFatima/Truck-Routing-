# Frontend

The React + TypeScript app for Weather-Aware Truck Routing. See the [main README](../README.md) for what it does and how to run the whole project.

```bash
npm install
npm run dev       # http://localhost:5173 (forwards /api to http://localhost:8000)
npm test          # Vitest + Testing Library
npm run lint      # oxlint
npm run build     # type-check and production build
```

Set `VITE_API_URL` in `.env` to the backend's address when the backend is served from a different domain.
