# CodeCompass AI TODO

## Complete the existing application shell and visual system
- [x] Build the actual application experience, including navigation, workspace, dashboard, and functional interactions.
- [x] Include Dashboard, AI Mentor, Practice, Learning History, Concepts, and Settings sections.
- [x] Preserve the supplied official Frame Studios logo and existing visual design.
- [x] Keep the frontend in vanilla HTML5, CSS3, and ES6+ JavaScript.

## Stage 1 — Database foundation
- [x] Enable the managed MySQL capability for the project.
- [x] Add a deterministic migration runner and migration status command.
- [x] Apply the initial schema for users, profiles, skills, app sessions, learning sessions, messages, code snapshots, progress events, and AI-run metadata.
- [x] Add database health reporting and parameterized query helpers.
- [x] Add later functionality through additive migrations without editing applied migrations destructively.

## Stage 2 — Authentication and account ownership
- [x] Implement real Manus OAuth, callback state binding, identity exchange, profile creation, application sessions, logout revocation, and protected ownership-aware APIs.
- [x] Wire sign-in state and authenticated profile/session actions into the existing UI without redesigning it.
- [ ] Add the portable external OIDC adapter for non-Manus deployments.
- [ ] Complete CSRF protection and rate limiting for all state-changing browser endpoints.

## Stage 3 — Genuine AI mentor workflows
- [x] Add a provider abstraction for the managed Manus LLM route and OpenAI-compatible deployments.
- [x] Discover the live managed model catalog instead of relying on an undocumented hardcoded model.
- [x] Add retryable provider calls, empty-output handling, JSON extraction, schema validation, and usage capture.
- [x] Implement adaptive context from learner profile, skill evidence, progress events, and session history.
- [x] Implement structured analysis, progressive hints, explanations, reviews, solution generation, and exercise generation workflows through one validated mentor contract.
- [x] Persist learner messages, mentor messages, AI runs, progress events, and skill signals.
- [ ] Pilot response quality/cost on representative learner sessions and tune prompts/model selection.

## Stage 4 — Adaptive learning and persistence
- [x] Persist dashboard metrics, history, concept progress, recommendations, and practice-card data through the database.
- [x] Implement per-language and per-topic recommendation scoring from learner evidence and completed attempts.
- [x] Add explicit practice-attempt start, hint, submit, complete, and abandon states with linked learning sessions.
- [ ] Add richer AI-based evaluation feedback and scoring for completed practice attempts.

## Stage 5 — Production hardening and portability
- [ ] Add production security headers, structured logs, CSRF tokens, rate limiting, and request timeouts across all mutating endpoints.
- [ ] Add external database/OIDC deployment instructions and a portable production configuration.
- [ ] Run the final production deployment rehearsal and document backup/export operations.
