# CodeCompass AI TODO

## Existing application and export
- [x] Preserve the existing Frame Studios branding, layout, colors, UI elements, and visual styling.
- [x] Keep the frontend strictly vanilla HTML5, CSS3, and ES6+ JavaScript.
- [x] Include local logo, font, and other required assets and retain a standalone Node/MySQL run path.

## Database and authentication
- [x] Enable managed MySQL, add the deterministic migration runner, and expose migration status.
- [x] Apply the initial schema for users, profiles, skills, app sessions, learning sessions, messages, code snapshots, progress events, and AI-run metadata.
- [x] Add additive learning persistence for exercises, attempts, concepts, recommendations, and dashboard metrics.
- [x] Add additive migration `003_skill_evidence_separation.sql` without editing applied migrations.
- [x] Implement real Manus OAuth, callback state validation, identity exchange, profile creation, signed application sessions, logout revocation, and ownership-aware APIs.
- [ ] Add a portable external OIDC adapter for deployments outside Manus.

## Genuine AI mentor
- [x] Use a server-side provider abstraction for managed Manus LLM and OpenAI-compatible deployments.
- [x] Prefer explicit `AI_MODEL`/`MANUS_LLM_MODEL` selection and make catalog discovery an optional fallback.
- [x] Scope model-catalog caches by provider kind, normalized base URL, API-key fingerprint, and discovery policy.
- [x] Implement bounded provider timeouts, transient retries, empty-output handling, JSON extraction, schema validation, usage capture, and persisted AI-run metadata.
- [x] Implement analysis, progressive hints, explanations, reviews, solution generation, and exercise workflows through the validated mentor contract.
- [x] Log technical provider failures server-side with redaction and return stable generic client errors with request IDs.
- [ ] Pilot response quality and cost on representative learner sessions and tune prompts/model selection.

## Adaptive learning and persistence
- [x] Persist dashboard metrics, history, concept progress, recommendations, and practice-card data.
- [x] Keep AI-inferred understanding separate from demonstrated ability through completed practice evidence.
- [x] Update recommendations and concept APIs from demonstrated evidence when available, with explicit inferred fallback.
- [x] Advance hint levels from 1 through 5 with a backend-enforced level-5 ceiling, persist practice hint counts across reloads and practice sessions, and reset on clear/new attempt.
- [x] Make completed practice attempts terminal with an atomic completion transition so demonstrated evidence cannot be duplicated by reopening or racing an attempt.
- [ ] Add richer AI-based evaluation feedback and scoring for completed practice attempts.

## Personal knowledge notebook
- [x] Add additive, user-owned notebook and durable extraction-job migrations with default-on capture.
- [x] Capture meaningful mentor takeaways asynchronously without delaying the main mentor response.
- [x] Add bounded source snapshots, ownership checks, exact/content-hash duplicate handling, and similar-entry preservation.
- [x] Add authenticated list/search/filter/detail/manual-save/edit/delete/archive/recover APIs and vanilla UI controls.
- [x] Preserve entries when source sessions/messages are deleted through snapshots and nullable source references.
- [ ] Add notebook export/backup rehearsal and operate a multi-instance worker strategy before horizontal scaling.

## Production hardening
- [x] Validate `Origin` or `Referer` for every state-changing API request, while retaining OAuth state validation separately.
- [x] Add separate in-memory mutation and AI rate limits with `Retry-After` responses.
- [x] Add security headers and keep managed Preview embeddable by omitting blocking frame headers.
- [x] Replace sensitive client-facing error details with stable codes/messages and request IDs.
- [x] Add structured server logs that redact prompts, code, questions, credentials, cookies, authorization values, provider response bodies, and query-bearing URLs.
- [x] Add repeatable security/regression tests covering all current mutating API routes, headers, generic errors, rate-limit behavior, model configuration/cache isolation, logging redaction, and frontend hint persistence contracts.
- [x] Design an injectable Redis-compatible fixed-window rate-limit store with atomic `INCR`/`PEXPIRE` behavior while preserving the in-memory development limiter.
- [x] Fail closed by default for forwarded client IP headers; only use `X-Forwarded-For` when `TRUST_PROXY=true` and the socket peer is listed in `TRUSTED_PROXY_IPS`.
- [x] Require exact `APP_ORIGIN` when `EXTERNAL_DEPLOYMENT=true`, and document the proxy header overwrite/trust boundary.
- [x] Make malformed cookies, JSON bodies, URLs, and oversized request bodies fail safely with consistent errors.
- [ ] Enable and operate the shared Redis/store adapter before horizontal scaling; the current managed runtime remains single-instance/in-memory.
- [ ] Run the final production deployment rehearsal and document backup/export operations.
- [ ] Add independent deployment guidance for external database/OIDC credentials and operational monitoring. Independent deployments must also set an exact `APP_ORIGIN` and sanitize forwarded-origin headers at the proxy.
