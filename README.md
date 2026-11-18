# CodeCompass AI

CodeCompass AI is a premium adaptive programming mentor interface for Frame Studios. The frontend remains entirely vanilla HTML5, CSS3, and ES6+ JavaScript. The backend now includes managed MySQL persistence, real Manus OAuth application sessions, and genuine structured AI mentor workflows. The existing UI, branding, layout, colors, and visual styling are preserved.

## Local development

Requirements: Node.js 18 or newer and a MySQL-compatible database.

```bash
cp .env.example .env
# Set DATABASE_URL. For local/external sign-in, also provide the OAuth variables.
npm install
npm run migrate
npm start
```

Then open `http://localhost:3000`.

`npm run migrate` is deterministic and additive. It creates the `schema_migrations` table and applies files under `db/migrations/` once. `npm run db:status` reports applied migrations. Managed Manus development supplies the database, OAuth, and built-in LLM credentials. Independent deployments may use the OpenAI-compatible `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL` settings.

## Current backend implementation

### Database — Stage 1 complete

Managed MySQL is enabled and migrations `001_initial` and `002_learning_persistence` are applied. The schema includes users, learner profiles, learner skills, application sessions, learning sessions, session messages, code snapshots, progress events, AI-run metadata, practice exercises, practice attempts, concept catalog/progress, learner recommendations, and materialized dashboard metrics, with ownership foreign keys and indexes.

### Authentication — Stage 2 complete

The application uses real Manus OAuth by default. The flow includes state/nonce binding, server-side authorization-code exchange, identity lookup, user upsert, learner-profile creation, signed HS256 application sessions, database-backed session records, logout/revocation, ownership-aware API guards, and the Preview-compatible `webdev_app_session` cookie. Secure Preview cookies use `SameSite=None; Secure`; local HTTP uses `SameSite=Lax`.

### Genuine AI and adaptive mentor — Stage 3 complete

The server now selects the managed Manus LLM route when its supplied credentials are present and supports an OpenAI-compatible provider for independent deployments. Managed model selection queries the live catalog and currently resolves to an available coding-capable model rather than relying on an undocumented hardcoded ID. Provider calls use bounded timeouts, transient retry behavior, empty-output handling, JSON extraction, and application-level schema validation.

The adaptive mentor contract supports analysis, progressive hints, explanations, code reviews, solution generation, and exercise generation. Each request incorporates the learner profile, current skills, recent progress events, and recent session messages. Learner attempts and mentor responses are persisted. AI runs record provider, model, usage, latency, workflow, and failure state. Structured learner skill signals update `learner_skills`, and the mentor can update the learner model summary on the profile.

The existing mentor UI now calls the live workflows for Analyze, Hint, Explain, Solution, and Exercise actions. It renders validated response fields only and retains the learner’s code and question when a provider failure occurs.

### Adaptive dashboard and practice persistence — Stage 4 complete

The dashboard now derives its learning pulse, streak, current thread, recent sessions, and recommended next exercise from authenticated database records. The practice library is seeded as local database content and supports owned attempts with started, submitted, completed, and abandoned states, saved source code, answer text, hint counts, completion timestamps, and progress events. Concept cards are backed by a catalog and learner-specific proficiency/confidence evidence. Recommendations are ranked from current focus, skill gaps, difficulty, and completed-attempt history.

## API endpoints

- `GET /api/health` — database readiness and AI-provider configuration.
- `GET /api/auth/status` — current authenticated user/profile state.
- `GET /api/auth/login?origin=<browser-origin>` — starts Manus OAuth with a bound state cookie.
- `GET /api/auth/callback` — validates state, exchanges the authorization code, creates the app user/session, and redirects to `/`.
- `POST /api/auth/logout` — revokes the database-backed app session and clears the cookie.
- `GET /api/me` — returns the authenticated user and profile.
- `GET /api/profile` and `PATCH /api/profile` — read and persist validated learner profile fields.
- `GET /api/sessions` and `POST /api/sessions` — list or create owned learning sessions and code snapshots.
- `GET /api/ai/status` — reports provider readiness and selected/available model state.
- `POST /api/ai/mentor` — authenticated structured mentor workflow. Set `action` to `analysis`, `hint`, `explanation`, `review`, `solution`, or `exercise`.
- `GET /api/dashboard` — authenticated dashboard metrics, current thread, recent sessions, and recommendation.
- `GET /api/practice` — authenticated exercise library with the learner’s latest attempt state.
- `POST /api/practice/attempts` — starts an owned practice attempt and linked practice session.
- `PATCH /api/practice/attempts/:id` — persists source code, answer text, hint count, status, score, and completion.
- `GET /api/history` — returns persisted learning sessions and practice attempts.
- `GET /api/concepts` — returns the concept catalog joined with learner-specific progress.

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
│   └── migrations/
│       ├── 001_initial.sql
│       └── 002_learning_persistence.sql
├── server/
│   ├── auth.js
│   ├── config.js
│   ├── db.js
│   ├── http.js
│   ├── learning.js
│   └── ai/
│       ├── context.js
│       ├── provider.js
│       └── schemas.js
├── public/manus-routes.json
├── plan.md
└── TODO.md
```

## Remaining implementation stages

Stage 4 is complete. Dashboard/history/concept/practice views now read persisted user-owned data, practice attempts have explicit lifecycle states, and recommendations are stored and ranked from learner evidence.

Stage 5 remains production hardening and portability: external OIDC support, CSRF protection for all state-changing browser requests, rate limiting, security headers, structured operational logs, backup/export procedures, and a final production deployment rehearsal. AI quality and cost should also be piloted on representative learner sessions before broad production rollout.
