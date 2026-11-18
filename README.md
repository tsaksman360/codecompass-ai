# CodeCompass AI

CodeCompass AI is a premium adaptive programming mentor interface for Frame Studios. The frontend remains entirely vanilla HTML5, CSS3, and ES6+ JavaScript, while the backend now includes a MySQL persistence foundation and real Manus OAuth application sessions. The existing UI, branding, layout, colors, and visual styling are preserved.

## Local development

Requirements: Node.js 18 or newer and a MySQL-compatible database for Stage 1/2 backend features.

```bash
cp .env.example .env
# Set DATABASE_URL. For local/external use, also provide the OAuth variables if sign-in is required.
npm install
npm run migrate
npm start
```

Then open `http://localhost:3000`.

`npm run migrate` is deterministic and additive. It creates the `schema_migrations` table and applies files under `db/migrations/` once. `npm run db:status` reports applied migrations. The managed Manus environment supplies `DATABASE_URL`, OAuth variables, and `MANUS_JWT_SECRET` after the database capability is enabled; an external deployment must provide equivalent values.

## Current backend implementation

### Database — Stage 1 complete

The managed MySQL capability is enabled and migration `001_initial` has been applied successfully. The schema includes `users`, `learner_profiles`, `learner_skills`, `app_sessions`, `learning_sessions`, `session_messages`, `code_snapshots`, `progress_events`, and `ai_runs`, with foreign keys, ownership indexes, and migration tracking.

### Authentication — Stage 2 complete

The application uses real Manus OAuth by default. The flow includes state/nonce binding, server-side authorization-code exchange, identity lookup, user upsert, learner-profile creation, signed HS256 application sessions, database-backed session records, logout/revocation, ownership-aware API guards, and the Preview-compatible `webdev_app_session` cookie. Secure Preview cookies use `SameSite=None; Secure`; local HTTP uses `SameSite=Lax` so development works without weakening production behavior.

The current interface shows a real logged-out state until authentication succeeds. Sign-in is available from the top bar and profile rail. Authenticated profile edits and mentor-session saves are persisted through the backend. Unauthenticated requests to `/api/profile`, `/api/sessions`, and `/api/ai/mentor` are rejected.

## API endpoints implemented in Stages 1–2

- `GET /api/health` — database readiness and provider status.
- `GET /api/auth/status` — current authenticated user/profile state.
- `GET /api/auth/login?origin=<browser-origin>` — starts Manus OAuth with a bound state cookie.
- `GET /api/auth/callback` — validates state, exchanges the authorization code, creates the app user/session, and redirects to `/`.
- `POST /api/auth/logout` — revokes the database-backed app session and clears the cookie.
- `GET /api/me` — returns the authenticated user and profile.
- `GET /api/profile` — returns the authenticated learner profile.
- `PATCH /api/profile` — persists validated learner profile fields.
- `GET /api/sessions` — returns the current user’s sessions.
- `POST /api/sessions` — creates a learning session and optional code snapshot.
- `GET /api/ai/status` — reports server-side AI provider configuration.
- `POST /api/ai/mentor` — existing provider proxy, now protected by authentication and progress-event logging.

## Folder structure

```text
codecompass/
├── index.html
├── server.js
├── package.json / package-lock.json
├── Dockerfile
├── .env.example
├── css/style.css
├── js/main.js
├── assets/images/frame-studios-logo.png
├── assets/fonts/
├── db/
│   ├── migrate.js
│   ├── status.js
│   └── migrations/001_initial.sql
├── server/
│   ├── auth.js
│   ├── config.js
│   ├── db.js
│   └── http.js
├── public/manus-routes.json
├── plan.md
└── TODO.md
```

## Remaining implementation stages

The following are intentionally not claimed as complete yet:

- Genuine production AI workflows for analysis, progressive hints, reviews, explanations, solution generation, and exercise generation.
- Adaptive skill inference and progress calculations driven by real AI/session evidence.
- Full persistence for every existing dashboard/history/concepts card and practice attempt UI.
- External OIDC adapter and independent-provider authentication configuration.
- Rate limiting, CSRF tokens for all state-changing browser forms, structured production logging, and final security-hardening review.
- Production deployment rehearsal and operational backup/export procedures.

The UI continues to show curated guided-demo hint/explanation controls until the AI workflow stage replaces them with validated provider responses. No demo response is presented as live AI.
