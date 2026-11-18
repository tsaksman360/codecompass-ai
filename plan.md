# CodeCompass AI — Implementation & Design Plan

## Current implementation status

The application keeps the original vanilla HTML/CSS/JavaScript interface and now has the first four backend stages implemented. The Node server exposes static assets and JSON APIs. Managed MySQL is enabled, additive migrations `001_initial` and `002_learning_persistence` are applied, Manus OAuth creates database-backed application sessions using the Preview-compatible `webdev_app_session` cookie, the mentor uses a structured provider abstraction with adaptive learner context and persisted AI-run evidence, and the dashboard/practice domain is now database-backed.

## Implemented backend structure

- `server.js`: HTTP server, API routing, static files, health endpoint, profile/session routes, OAuth callbacks, and AI proxy protection.
- `server/config.js`: environment loading, public-origin calculation, cookie/security helpers, and configuration access.
- `server/db.js`: pooled MySQL client, parameterized query helpers, and database health checks.
- `server/auth.js`: Manus OAuth, state binding, authorization-code exchange, identity lookup, HS256 session tokens, session persistence, cookie handling, and logout revocation.
- `server/http.js`: JSON responses, redirects, request parsing, and safe static path handling.
- `server/ai/provider.js`: managed Manus/OpenAI-compatible provider selection, live model discovery, retry behavior, JSON extraction, and validated mentor calls.
- `server/ai/schemas.js`: structured mentor contract and application-level validation/normalization.
- `server/ai/context.js`: profile, skills, progress, and recent session context assembly.
- `server/learning.js`: dashboard metrics, recommendations, practice attempts, history, and concept progress.
- `db/migrate.js`: deterministic additive migration runner.
- `db/status.js`: migration inspection command.
- `db/migrations/001_initial.sql`: users, profiles, skills, app sessions, learning sessions, messages, code snapshots, progress events, and AI run metadata.

## Frontend structure

- `index.html`: application shell and semantic view containers.
- `css/style.css`: design tokens, responsive layout, component styling, light/dark themes, editor and workspace styling.
- `js/main.js`: navigation, real auth state, profile persistence, authenticated session creation, existing local UI interactions, and provider status handling.
- `assets/images/frame-studios-logo.png`: supplied official Frame Studios logo.
- `assets/fonts/`: locally vendored Manrope and DM Mono files.
- `public/manus-routes.json`: declared page route.

## Database and authentication decisions

The managed database is MySQL-compatible and is shared between development and publication. The schema uses explicit ownership foreign keys and indexes. Migrations are committed and run through `npm run migrate`; they are not silently rewritten at application startup. The first migration is additive and safe to run repeatedly.

Manus OAuth is the default application authentication provider. OAuth state is bound to a short-lived cookie, the authorization code is exchanged server-side, the identity is upserted into `users`, and a learner profile is created on first login. The app session JWT is signed with `MANUS_JWT_SECRET`, contains an application ID and session JTI, and is checked against `app_sessions` on protected requests. The cookie name is fixed to `webdev_app_session` for Preview compatibility. Secure embedded HTTPS uses `SameSite=None; Secure`; local HTTP uses `SameSite=Lax`.

## Design

### Alternative styles considered

1. **Editorial developer studio** — 0.06
2. **Terminal atelier** — 0.03
3. **Quiet academic lab** — 0.08

Chosen: **Editorial developer studio**.

- **Design Movement:** Swiss editorial systems translated into a premium developer workbench.
- **Core Principles:** clear hierarchy, generous breathing room, purposeful contrast, and visible learning progress.
- **Color Philosophy:** warm ivory makes the product feel human and approachable; near-black anchors technical focus; orange acts as an energetic mentor signal reserved for action and progress.
- **Layout Paradigm:** a fixed rail and asymmetric content canvas, with the active learning workspace treated as a focused studio rather than a generic dashboard grid.
- **Signature Elements:** orange vertical progress markers, compact eyebrow labels, and dark inset editor panels with warm code syntax accents.
- **Interaction Philosophy:** every interaction should help the learner choose a next step—hint, retry, explain, or reveal—rather than simply produce an answer.
- **Animation:** short 160–240ms ease-out transitions for view changes, nav states, and feedback cards; no decorative motion that competes with code.
- **Typography System:** system UI sans for product clarity, with monospace for code, metrics, and technical labels. Strong 11–14px uppercase eyebrows pair with 28–48px editorial headings.
- **Brand Essence:** an adaptive programming studio for people who want to become better programmers, not just ship code. Personality: patient, exacting, encouraging.
- **Brand Voice:** direct, calm, and specific. Example lines: “Try one more move before we reveal it.” “Your error is useful evidence.”
- **Wordmark & Logo:** preserve the official supplied Frame Studios logo exactly; CodeCompass uses a compact compass-line mark built with CSS as a product UI accent only, never as a replacement for the supplied brand asset.
- **Signature Brand Color:** `#FF5A36`, used as a focused signal for progress, action, and mentor guidance.

## Next stages

The next implementation stage will improve AI-based practice evaluation, recommendation quality, and explicit learner feedback loops. Later work will add the portable OIDC adapter and complete production hardening with CSRF protection, rate limiting, security headers, structured logs, backup/export operations, and deployment rehearsals. AI quality and cost should be piloted on representative learner sessions before broad rollout.
