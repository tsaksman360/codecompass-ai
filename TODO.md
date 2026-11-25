# CodeCompass AI TODO

## Deliver the adaptive application shell and navigation
- Build the actual application experience, including navigation, workspace, dashboard, and functional interactions; do not deliver only a landing page.
- Include Dashboard, AI Mentor, Practice, Learning History, Concepts, and Settings sections.
- Every visible button must have a meaningful interaction or clearly indicate that its feature is not yet available.

## Deliver the premium Frame Studios visual system
- Reuse the supplied official Frame Studios logo asset without redesigning, recreating, distorting, or replacing it.
- Use #FF5A36, #111111, #F6F4EF, #FFFFFF, and #555555 with warm ivory/white surfaces, near-black typography, orange actions, subtle borders, controlled shadows, rounded corners, professional spacing, and a dark code editor.
- Avoid generic AI dashboard aesthetics, excessive gradients, unnecessary glassmorphism, and overwhelming visual effects.

## Deliver the adaptive learner experience
- During onboarding assess programming experience, languages, technologies being learned, and learning goals.
- Infer skill levels from interactions and allow users to update them; do not assume the same proficiency across all languages/topics.
- Adapt explanations for beginner, intermediate, and advanced learners.

## Deliver the AI Mentor workspace
- Include code editor, language selection, editable code, AI conversation panel, code analysis, progressive hints, explanation mode, solution reveal, and clear distinction between suggestions and complete solutions.
- Support code questions, error messages, contextual analysis, code reviews, independent attempts, and practice of similar problems.
- Show a clear setup state instead of pretending mock responses are real AI when no provider is configured.

## Deliver learning support sections
- Dashboard: welcome, current activity, recent sessions, progress, recommended exercises, and quick workspace access.
- Practice: realistic exercises, difficulty/topics, hints/feedback, and progress tracking.
- Learning History: sessions, questions/explanations, saved snippets, completed exercises, and struggling topics.
- Concepts: explanations, examples, practical exercises, and proficiency indicators.
- Settings: profile, programming preferences, skill level, teaching preferences, theme, and AI provider status.

## Deliver editable source and local setup
- Use HTML5, vanilla CSS3, and vanilla ES6+ JavaScript only for the frontend.
- Keep API keys server-side, keep AI integration provider-independent, and provide `.env.example` when configuration is required.
- Provide complete editable source code, required assets, clean folder structure, and local run instructions.

## Static-build hardening completed
- [x] Apply strict same-origin checks to the existing state-changing AI request and reject disallowed browser origins.
- [x] Add in-memory rate limiting with a stricter AI request budget and `Retry-After` responses.
- [x] Add security headers without blocking the cross-site managed Preview iframe.
- [x] Return generic production-safe provider errors while logging request IDs and non-sensitive provider diagnostics server-side.
- [x] Support explicit `AI_MODEL` selection with optional provider model discovery and configuration-scoped discovery caching.
- [x] Advance frontend progressive hints from level 1 through level 5 and reset the sequence when a session is cleared or saved.

## Full-stack production work still outstanding in this checkout
- [ ] Add real authentication and database-backed ownership before claiming protection for authenticated routes; this static checkout has no auth, database, or learner-proficiency modules.
- [ ] Add demonstrated-vs-AI-inferred proficiency calculations once learner profiles, attempts, and progress tables exist.
- [ ] Replace the single-process in-memory rate limiter with a shared store for multi-instance production deployment.
- [ ] Add automated unit, API, browser, and security regression tests in CI.
