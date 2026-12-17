# LEEP React frontend

The React + Vite frontend talks to the FastAPI application in the repository root.
See the root [README](../README.md) for Auth0 setup and complete local run instructions.

Run the API on port 8000 and the Vite dev server on port 5173. Vite proxies `/api`
requests to the local API. Provider secrets belong only in the API process environment;
never put them in a `VITE_*` variable.
