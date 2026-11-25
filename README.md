# CodeCompass AI — Export Package

CodeCompass AI is a premium adaptive programming mentor interface for Frame Studios. The frontend is entirely vanilla HTML5, CSS3, and ES6+ JavaScript. It follows the product principle “Guide, don’t just give answers” through a dashboard, guided mentor workspace, practice library, learning history, concepts atlas, and learner settings.

## Run independently outside Manus

Requirements: Node.js 18 or newer. No package installation is required because the project has no runtime dependencies.

```bash
# from the project folder
npm start
```

Then open `http://localhost:3000` in a browser. The application is served by `server.js`; it does not require Manus services, a build tool, a framework, or an internet connection for its interface, fonts, logo, and demo interactions.

To connect a real OpenAI-compatible provider, copy `.env.example` to `.env` and fill in `AI_PROVIDER`, `AI_BASE_URL`, and `AI_API_KEY`. Set `AI_MODEL` explicitly for production. If it is empty and `AI_MODEL_DISCOVERY=true`, the server can discover a model through `/models`; discovery is cached by provider configuration and API-key fingerprint. The key remains server-side. Without those values, the application stays in clearly labelled guided demo mode and does not pretend static guidance is live AI.

The current static server also applies same-origin validation to browser-originated AI POST requests, separate in-memory rate limits for AI and other writes, security headers compatible with managed Preview embedding, request IDs, and generic client-facing provider errors. Provider failures are logged server-side without prompts, code, questions, authorization values, or API keys.

## Folder structure

```text
codecompass/
├── index.html                    Application shell and all primary views
├── server.js                     Standalone Node server and secure AI proxy
├── package.json                  Zero-dependency start script
├── Dockerfile                    Optional production container entrypoint
├── .env.example                  Server-side provider configuration template
├── .gitignore                    Keeps local credentials and dependencies out of commits
├── css/
│   └── style.css                 Brand tokens, layout, responsive styling, themes
├── js/
│   └── main.js                   Navigation, state, interactions, local persistence
├── assets/
│   ├── images/
│   │   └── frame-studios-logo.png Supplied official Frame Studios asset
│   └── fonts/                    Vendored Manrope and DM Mono font files + notice
├── public/
│   └── manus-routes.json          Harmless route manifest used by the managed preview
├── README.md                     This export and handoff guide
├── plan.md                       Design and implementation decisions
└── TODO.md                       Requirement-traceable delivery list
```

The project contains no `node_modules`, framework scaffold, frontend build dependency, CDN import, remote font import, or external image dependency. The supplied logo remains unchanged; CSS only crops it when displayed in the compact navigation rail.

## Feature status

| Area | Status | Notes |
| --- | --- | --- |
| Dashboard, navigation, responsive layout, and all six product views | Fully functional locally | View switching and UI controls work without a backend. |
| Code editor, language selection, line numbers, conservative formatting | Fully functional locally | The editor is a maintainable textarea-based editor with no framework dependency. |
| Theme toggle, learner name, session save, history search, notes export | Fully functional locally | These use browser `localStorage` or a client-side text download. |
| Guided hints, concept explanations, and solution reveal controls | Functional static workflow | Hints advance from level 1 through level 5 and reset when a session is cleared or saved; live requests include the current level when a provider is configured. |
| Dashboard metrics, exercises, concept scores, and recent sessions | Mock/example data | The UI is populated with realistic product examples; no database is connected. |
| AI provider status endpoint | Fully functional backend | `GET /api/ai/status` reports whether server-side provider settings are complete. |
| Live mentor endpoint | Backend-ready, requires provider | `POST /api/ai/mentor` forwards requests to the configured OpenAI-compatible provider without exposing the API key. It returns a clear 503 setup state when unconfigured. |
| Authentication, multi-user accounts, server persistence, and shared learning history | Not implemented | These require a database/authentication layer before production use. |
| Exercise generation, adaptive inference, and per-user proficiency analytics | UI-ready, backend/AI integration required | The interface surfaces the intended workflows; real generation and inference need live provider and persistence logic. |

## Server endpoints

- `GET /api/ai/status` — returns the honest provider configuration state.
- `POST /api/ai/mentor` — accepts `{ "action", "hintLevel", "question", "code", "language", "level" }`, applies origin/rate-limit checks, and forwards a structured tutoring request when a provider is configured.
- `GET /api/health` — unauthenticated service and AI readiness check.
- `GET /manus-routes.json` — serves the route manifest.
- Any other static path — serves files from the project root.

## Export notes

The `plan.md`, `TODO.md`, and `public/manus-routes.json` files are retained intentionally: the first two document the design and requirements, while the route manifest is a small harmless static file used by the managed preview. All application assets required for the current UI are local and included in this export.
