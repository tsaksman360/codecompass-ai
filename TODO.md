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
- [ ] Add later migrations as future application features require them; do not edit applied migrations destructively.

## Stage 2 — Authentication and account ownership
- [x] Implement real Manus OAuth login, callback, state binding, and server-side identity exchange.
- [x] Create and update the local user record from the authenticated Manus identity.
- [x] Create the learner profile on first authentication.
- [x] Issue and validate the Preview-compatible `webdev_app_session` cookie.
- [x] Store application sessions in the database and revoke them on logout.
- [x] Add authenticated `/api/me`, `/api/profile`, and `/api/sessions` routes with ownership checks.
- [x] Wire sign-in state and authenticated profile/session actions into the existing UI without redesigning it.
- [ ] Add the portable external OIDC adapter for non-Manus deployments.
- [ ] Complete CSRF protection and rate limiting for all state-changing endpoints.

## Stage 3 — Genuine AI mentor workflows
- [ ] Use the managed Manus LLM service or a configured OpenAI-compatible provider through a provider abstraction.
- [ ] Implement validated structured workflows for code analysis, progressive hints, explanations, code reviews, solution generation, and exercise generation.
- [ ] Replace curated demo mentor responses with live provider responses; never claim demo output is live AI.
- [ ] Persist AI-run metadata, failures, usage, and retry state.

## Stage 4 — Adaptive learning and persistence
- [ ] Persist all dashboard, history, concept, practice, attempt, and progress data through the database.
- [ ] Implement per-language and per-topic skill inference.
- [ ] Generate similar exercises from real learner evidence.
- [ ] Update recommendations and proficiency snapshots from completed interactions.

## Stage 5 — Production hardening and portability
- [ ] Add production security headers, structured logs, CSRF tokens, rate limiting, and request timeouts.
- [ ] Add external database/OIDC deployment instructions and a portable production configuration.
- [ ] Run the final production deployment rehearsal and document backup/export operations.
