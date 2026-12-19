# LEEP

LEEP currently has two frontends:

- The original Streamlit application (`ui.py`), which remains intact.
- The React + Vite application (`frontend/`), which calls the Python FastAPI bridge (`api.py`).

The React app reuses the existing TMDB, OMDb, Gemini embedding, Grok text-generation,
Supabase, recommendation and editorial services. All provider credentials remain in the
API process; none belong in browser `VITE_*` variables.

## Local setup

### 1. Configure Auth0

Use an Auth0 Single Page Application. The frontend can sign users in without an API
audience. To use the protected FastAPI endpoints, create an Auth0 API and use its
exact Identifier as both `AUTH0_AUDIENCE` and `VITE_AUTH0_AUDIENCE`. Configure the API
to sign access tokens with RS256.

For local development, add both `http://127.0.0.1:5173` and `http://localhost:5173`
to the SPA's allowed callback URLs, allowed logout URLs and allowed web origins. Add
both origins to the API's `CORS_ORIGINS` value.

### 2. Configure server-side environment

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
notepad .env
```

Set the Auth0 domain and SPA client ID. Set `AUTH0_AUDIENCE` to the Identifier of an
Auth0 API if the FastAPI endpoints will be used. Add the existing provider and Supabase
credentials needed by the features you want to use. `TMDB_KEY` is needed for
live movie data; without it, the existing sample catalogue is used. Supabase is needed
for cross-device saved lists and admin features. Gemini is used only for semantic
embeddings; XAI is optional for Grok text suggestions.

Do not commit `.env`, paste credentials into chat, or set provider keys as frontend
variables. `.env` is ignored by Git.

### 3. Install Python dependencies and run the API

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn api:app --reload --env-file .env --host 127.0.0.1 --port 8000
```

The health endpoint is `http://127.0.0.1:8000/api/health`; FastAPI's local API
documentation is at `http://127.0.0.1:8000/docs`.

### 4. Configure and run React

Open a second PowerShell window:

```powershell
Set-Location frontend
Copy-Item .env.example .env.local
notepad .env.local
npm ci
npm run dev
```

Set `VITE_AUTH0_DOMAIN` and `VITE_AUTH0_CLIENT_ID` in `frontend/.env.local`. Leave
`VITE_AUTH0_AUDIENCE` empty unless you created an Auth0 API with that exact Identifier.
If the API is configured, set the same Identifier for `VITE_AUTH0_AUDIENCE` and
`AUTH0_AUDIENCE`. Then open the Vite URL printed in the terminal (normally
`http://localhost:5173`). The local Vite server proxies `/api` to port 8000.

### Streamlit remains available

The original app still starts with its existing Streamlit command and
`.streamlit/secrets.toml`. Running the React app does not replace, delete or modify
that app. The React API reads environment variables separately.

## Implemented React functionality

- Auth0 sign-in, verified access-token checks, account display, sign-out and password-reset email.
- Existing industry filter, title search, actor discovery, description search, trending, upcoming,
  recommendations, liked/watched/reminder lists, movie detail, cast/crew, similar films and
  user-initiated trailer playback.
- Editor's Choice, Hidden Gems, Cinematic Vault collections, and protected admin management and
  statistics backed by the existing Supabase tables.
- Progressive homepage sections, lazy-loaded posters, debounced actor search, responsive layouts,
  and light/dark theme selection.

The API uses existing database tables only. It does not execute migrations or modify the
production schema. Supabase must already have the tables required by each feature.

## Before Vercel deployment

- Deploy the Vite frontend and FastAPI API separately, or explicitly configure and validate a
  supported Vercel Python Function arrangement. This repository does not yet include Vercel
  configuration.
- Set Auth0 callback/logout/web-origin URLs and API CORS origins to the deployed HTTPS origins.
- Set frontend Auth0 variables in Vercel. Set provider keys, Supabase credentials and Auth0 API
  verification settings only in the backend host's server-side environment.
- Provide persistent API hosting for Supabase-backed user data and verify the host's request
  duration limits. The admin Hidden Gems refresh can run for up to 150 seconds; it should be
  moved to a scheduled/background worker before relying on serverless request execution.
- Verify Auth0 and Supabase production settings and manually smoke-test login, movie search,
  semantic search (if configured), recommendations, homepage sections and administrator actions.
- No production database migration has been run as part of this migration.
