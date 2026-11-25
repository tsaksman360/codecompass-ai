# CodeCompass AI — Implementation & Design Plan

## Current implementation status

The application keeps the original vanilla HTML/CSS/JavaScript interface and now has the first four backend stages plus the current single-instance hardening stage implemented. The Node server exposes static assets and JSON APIs. Managed MySQL migrations `001_initial`, `002_learning_persistence`, and additive `003_skill_evidence_separation` are applied by the deterministic runner. Manus OAuth creates database-backed application sessions using the Preview-compatible `webdev_app_session` cookie. The mentor uses a structured provider abstraction with adaptive learner context and persisted AI-run evidence. The dashboard and practice domain are database-backed.

## Implemented backend structure

- `server.js`: HTTP server, API routing, same-origin mutation guard, rate-limit enforcement, safe error envelopes, request IDs, static files, health endpoint, profile/session routes, OAuth callbacks, and AI proxy protection.
- `server/config.js`: environment loading, public-origin calculation, cookie/security helpers, and configuration access.
- `server/db.js`: pooled MySQL client, parameterized query helpers, and database health checks.
- `server/auth.js`: Manus OAuth, state binding, authorization-code exchange, identity lookup, HS256 session tokens, session persistence, cookie handling, and logout revocation.
- `server/http.js`: JSON responses, redirects, request parsing, request IDs, security headers, and safe static path handling. Preview remains embeddable because no blocking `X-Frame-Options` or restrictive `frame-ancestors` header is emitted.
- `server/security.js`: strict `Origin`/`Referer` validation and separate in-memory mutation/AI limiters.
- `server/logger.js`: structured redacted operational and provider-error logging.
- `server/ai/provider.js`: managed Manus/OpenAI-compatible provider selection, explicit model preference, optional live model discovery, configuration-scoped catalog caching, retry behavior, and validated mentor calls.
- `server/ai/schemas.js`: structured mentor contract and application-level validation/normalization.
- `server/ai/context.js`: profile, inferred skill evidence, demonstrated skill evidence, progress, and recent session context assembly.
- `server/learning.js`: dashboard metrics, recommendations, practice attempts, separate evidence updates, history, and concept progress.
- `db/migrate.js`: deterministic additive migration runner.
- `db/status.js`: migration inspection command.
- `db/migrations/003_skill_evidence_separation.sql`: additive evidence and dashboard columns; earlier migrations remain unchanged.

## Frontend structure

- `index.html`: application shell and semantic view containers.
- `css/style.css`: design tokens, responsive layout, component styling, light/dark themes, editor and workspace styling.
- `js/main.js`: navigation, real auth state, profile persistence, authenticated session creation, live mentor actions, progressive hint state, practice hint persistence, existing local UI interactions, and provider status handling.
- `assets/images/frame-studios-logo.png`: supplied official Frame Studios logo.
- `assets/fonts/`: locally vendored Manrope and DM Mono files.
- `public/manus-routes.json`: declared page route.

## Database and authentication decisions

The managed database is MySQL-compatible and is shared between development and publication. The schema uses explicit ownership foreign keys and indexes. Migrations are committed and run through `npm run migrate`; they are not silently rewritten at application startup. The original migrations are immutable. Migration 003 adds inferred and demonstrated evidence columns and backfills existing skill rows as inferred evidence because their original source was AI mentor signals.

Manus OAuth is the default application authentication provider. OAuth state is bound to a short-lived cookie, the authorization code is exchanged server-side, the identity is upserted into `users`, and a learner profile is created on first login. The app session JWT is signed with `MANUS_JWT_SECRET`, contains an application ID and session JTI, and is checked against `app_sessions` on protected requests. The cookie name is fixed to `webdev_app_session` for Preview compatibility. Secure embedded HTTPS uses `SameSite=None; Secure`; local HTTP uses `SameSite=Lax`.

All state-changing API methods are guarded centrally. A browser request must provide an `Origin` or `Referer` that resolves to the configured/public application origin; when both are present they must match. OAuth callback state validation remains independent. Mutation requests use an in-memory per-process limiter, with a stricter scope for AI mentor calls. A shared Redis or equivalent store is required before running multiple application instances.

## AI provider decisions

`AI_MODEL` is preferred, with `MANUS_LLM_MODEL` accepted as a compatibility alias. When no explicit model is set, discovery may query `/models` if `AI_MODEL_DISCOVERY` is enabled (the default preserves the managed setup). Setting it to `false` requires an explicit model. Catalog entries are keyed by provider kind, normalized base URL, an API-key fingerprint, and discovery policy, so one provider cannot reuse another provider's catalog. Status responses expose only provider/model source metadata; credentials and prompts never leave the server.

## Learning evidence decisions

AI mentor signals update only inferred proficiency, inferred confidence, and inferred evidence count. A practice attempt updates demonstrated proficiency, confidence, and evidence only when it transitions into `completed`; completed attempts are terminal and cannot be reopened to count evidence twice. A missing score is treated as completion evidence with lower confidence rather than as a perfect result. Concepts expose both tracks and use demonstrated proficiency as the effective score when it exists. Recommendations use demonstrated evidence when available and inferred evidence as a clearly defined fallback. Dashboard metrics retain AI confidence separately from demonstrated progress.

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

## Outstanding work

The independent portability adapter, shared distributed rate limiting, representative AI quality/cost pilot, richer AI-based practice evaluation, backup/export rehearsal, and final target-environment deployment rehearsal remain open. Independent deployments must set an exact `APP_ORIGIN` and ensure the edge proxy overwrites forwarded-origin headers; managed Preview provides that trusted proxy boundary. These are tracked in `TODO.md`; they are intentionally not disguised as complete in the current handoff.
