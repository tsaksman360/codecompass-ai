# CodeCompass AI

CodeCompass AI is a premium adaptive programming mentor interface for Frame Studios. The frontend remains entirely vanilla HTML5, CSS3, and ES6+ JavaScript. The backend includes managed MySQL persistence, real Manus OAuth application sessions, and genuine structured AI mentor workflows. The existing UI, branding, layout, colors, and visual styling are preserved.

## Local development

Requirements: Node.js 18 or newer and a MySQL-compatible database.

```bash
cp .env.example .env
# Set DATABASE_URL. For local/external sign-in, also provide the OAuth variables.
npm install
npm run migrate
npm run db:status
npm test
npm start
```

Then open `http://localhost:3000`.

`npm run migrate` is deterministic and additive. It creates the `schema_migrations` table and applies files under `db/migrations/` once. Managed Manus development supplies the database, OAuth, and built-in LLM credentials. Independent deployments may use the OpenAI-compatible `AI_BASE_URL`, `AI_API_KEY`, and explicit `AI_MODEL` settings.

## Current backend implementation

### Database and evidence model — complete

Managed MySQL migrations `001_initial`, `002_learning_persistence`, and additive migration `003_skill_evidence_separation` provide users, profiles, skills, application sessions, learning sessions, messages, code snapshots, progress events, AI-run metadata, practice exercises, practice attempts, concept catalog/progress, learner recommendations, and dashboard metrics. Migration 003 preserves the existing columns while adding separate inferred and demonstrated skill evidence fields. Existing legacy skill values are treated as prior AI-inferred evidence during the additive backfill.

### Authentication — complete for Manus deployments

The application uses real Manus OAuth by default. The flow includes state/nonce binding, server-side authorization-code exchange, identity lookup, user upsert, learner-profile creation, signed HS256 application sessions, database-backed session records, logout/revocation, ownership-aware API guards, and the Preview-compatible `webdev_app_session` cookie. Secure Preview cookies use `SameSite=None; Secure`; local HTTP uses `SameSite=Lax`. Portable external OIDC remains outstanding.

### Genuine AI and adaptive mentor — complete

The server supports the managed Manus LLM route and OpenAI-compatible providers. Production can explicitly select `AI_MODEL` (or `MANUS_LLM_MODEL`); automatic catalog discovery is an optional fallback controlled by `AI_MODEL_DISCOVERY`. Discovery caches are isolated by provider kind, normalized base URL, API-key fingerprint, and discovery policy. Provider calls use bounded timeouts, transient retry behavior, empty-output handling, JSON extraction, and application-level schema validation.

The adaptive mentor contract supports analysis, progressive hints, explanations, code reviews, solution generation, and exercise generation workflows. Each request incorporates the learner profile, separate skill evidence tracks, recent progress events, and recent session messages. Learner attempts and mentor responses are persisted. AI runs record provider, model, usage, latency, workflow, and failure state. Technical provider failures are structured and redacted in server logs; clients receive stable generic error messages and a request ID.

### Adaptive dashboard and practice persistence — complete

The dashboard derives its learning pulse, streak, current thread, recent sessions, and recommended next exercise from authenticated database records. The practice library is seeded as local database content and supports owned attempts with started, submitted, completed, and abandoned states, saved source code, answer text, hint counts, completion timestamps, and progress events. Completed attempts update demonstrated evidence only; mentor learned signals update inferred evidence only. Concept and recommendation APIs expose both tracks and use demonstrated evidence when it exists, falling back to inferred evidence for learners without attempts.

### Personal knowledge notebook — complete for the current single-process runtime

Additive migration `004_knowledge_notebook.sql` adds a default-on `knowledge_capture_enabled` profile setting, user-owned `knowledge_entries`, and a durable `knowledge_capture_jobs` queue. Meaningful mentor responses are prefiltered and queued after the synchronous mentor response has completed; a background worker performs structured extraction, records a separate `knowledge_extraction` AI run, retries transient failures, and never changes the mentor response if extraction fails. Manual saving reuses the persisted mentor message and does not make a second AI request.

Notebook entries retain bounded question/mentor/code snapshots, are protected by user-scoped source lookups, support exact content-hash duplicate detection and similar canonical-key detection, and survive deletion of their source message/session because the snapshot is retained and source foreign keys are nullable. Authenticated notebook APIs support search/filtering, detail, edit, delete, archive, recovery, and manual save from a mentor response. The existing four-row legacy catalog and `GET /api/concepts` response remain compatible while the Concepts screen now renders the personal notebook.

## Security hardening — complete for the current single-instance runtime

- Every state-changing `/api` request is required to carry a matching `Origin` or `Referer`; when both are present they must agree. OAuth callback state validation remains a separate control.
- In-memory mutation and stricter AI rate limits return `429`, `Retry-After`, and rate-limit headers. These limits are per process and must move to a shared store such as Redis before horizontal scaling.
- `server/rate-limit-store.js` includes an injectable Redis-compatible fixed-window adapter using an atomic `INCR`/`PEXPIRE` script, and `rateLimitWithStore(req, scope, store)` is the async integration path. A Node Redis-compatible client must provide `eval(script, { keys, arguments })`. The managed single-instance runtime intentionally continues using the in-memory store; distributed storage becomes mandatory before running multiple application instances.
- Rate-limit identity ignores `X-Forwarded-For` by default and uses the socket peer, preventing trivial header rotation bypasses. To use client IPs behind a trusted reverse proxy, set `TRUST_PROXY=true`, list the proxy peer addresses exactly in `TRUSTED_PROXY_IPS`, and configure the proxy to overwrite (not append) forwarded headers.
- Responses include `X-Content-Type-Options`, strict referrer policy, permissions policy, a self-hosted CSP, and request IDs. No `X-Frame-Options` or restrictive `frame-ancestors` policy is sent, so managed Preview remains embeddable.
- API failures use stable generic client messages and codes. Structured logs redact authorization values, cookies, API keys, prompts, questions, code, request bodies, response bodies, and query-bearing URLs.
- The frontend advances hint requests from level 1 through level 5, caps further requests at level 5, and resets the counter on clear/new practice attempt; active practice attempts rehydrate their linked session, saved code, answer, and hint count after reload.
- Completed practice attempts use an atomic terminal transition so concurrent completion requests cannot duplicate demonstrated evidence.
- Independent production deployments must set `APP_ORIGIN` to the exact browser origin and use a proxy that overwrites, rather than forwards client-supplied, `X-Forwarded-Host` and `X-Forwarded-Proto` headers; configured `APP_ORIGIN` takes precedence in the application; managed Preview supplies the trusted forwarding boundary.
- Run `npm test` for the repeatable audit suite covering every current mutating API route, headers, generic errors, rate limits, model configuration/cache isolation, logging redaction, and frontend persistence contracts.
- Malformed percent-encoded cookies are ignored safely, JWT headers/payloads and OAuth callback redirect origins are validated, JSON bodies must be objects, oversized bodies return `413`, and malformed API URLs return controlled `400`/configuration errors.

For an independent reverse-proxy deployment, set `EXTERNAL_DEPLOYMENT=true` and an exact `APP_ORIGIN` such as `https://learn.example.com`. Configure the proxy to overwrite `X-Forwarded-Host`, `X-Forwarded-Proto`, and `X-Forwarded-For`; never pass through client-supplied values. Leave `TRUST_PROXY=false` unless the application can identify the proxy socket peers exactly. If client IPs are required for rate limits, set `TRUST_PROXY=true` and `TRUSTED_PROXY_IPS` to the proxy peer IP list. Without that explicit trust configuration, the application uses the direct socket peer, which is fail-closed but may group clients behind one proxy address.

## API endpoints

- `GET /api/health` — database readiness and AI-provider configuration.
- `GET /api/auth/status` — current authenticated user/profile state.
- `GET /api/auth/login?origin=<browser-origin>` — starts Manus OAuth with a bound state cookie.
- `GET /api/auth/callback` — validates state, exchanges the authorization code, creates the app user/session, and redirects to `/`.
- `POST /api/auth/logout` — same-origin session revocation and cookie clearing.
- `GET /api/me` — returns the authenticated user and profile.
- `GET /api/profile` and `PATCH /api/profile` — read or persist validated learner profile fields; PATCH is same-origin protected.
- `GET /api/sessions` and `POST /api/sessions` — list or create owned learning sessions and code snapshots; POST is same-origin protected.
- `GET /api/ai/status` — reports provider readiness, selected model, source, and discovery policy.
- `POST /api/ai/mentor` — authenticated, same-origin, rate-limited structured mentor workflow. Set `action` to `analysis`, `hint`, `explanation`, `review`, `solution`, or `exercise`.
- `GET /api/dashboard` — authenticated dashboard metrics, current thread, recent sessions, and recommendation.
- `GET /api/practice` — authenticated exercise library with the learner’s latest attempt state.
- `POST /api/practice/attempts` — same-origin, rate-limited start of an owned practice attempt and linked session.
- `PATCH /api/practice/attempts/:id` — same-origin, rate-limited persistence of source code, answer text, hint count, status, score, and completion.
- `GET /api/history` — returns persisted learning sessions and practice attempts.
- `GET /api/concepts` — returns the concept catalog joined with inferred and demonstrated learner progress.
- `GET /api/knowledge?search=&category=&language=&status=` — lists the authenticated learner’s active or archived notebook entries.
- `GET /api/knowledge/:id` — opens one owned notebook entry with its bounded source snapshot.
- `POST /api/knowledge/from-mentor` — manually saves an existing owned mentor message without another AI request.
- `PATCH /api/knowledge/:id` — edits an entry or changes its `active`/`archived` status for recovery.
- `DELETE /api/knowledge/:id` — permanently deletes one owned notebook entry.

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
│       ├── 002_learning_persistence.sql
│       ├── 003_skill_evidence_separation.sql
│       └── 004_knowledge_notebook.sql
├── server/
│   ├── auth.js
│   ├── config.js
│   ├── db.js
│   ├── http.js
│   ├── knowledge.js
│   ├── learning.js
│   ├── logger.js
│   ├── security.js
│   └── ai/
│       ├── context.js
│       ├── provider.js
│       └── schemas.js
├── public/manus-routes.json
├── plan.md
└── TODO.md
```

## Production readiness status

Complete for the current single-instance Manus runtime: vanilla frontend, local assets, database migrations, Manus OAuth, genuine AI workflows, adaptive persistence, strict origin validation, in-memory rate limiting, security headers, safe error envelopes, structured redacted logging, explicit model configuration, isolated catalog caching, progressive hint persistence, and separate inferred/demonstrated proficiency evidence.

Still outstanding before a broad independent production rollout: external OIDC adapter, shared distributed rate limiting, representative AI quality/cost pilot, richer AI-based practice evaluation, notebook export/backup rehearsal, and a final deployment rehearsal against the target provider/database. The current capture worker is durable across normal job retries but intentionally single-process; operate the shared queue/worker strategy before horizontal scaling. See `TODO.md` for the tracked list.
