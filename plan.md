# CodeCompass AI — Implementation & Design Plan

## Implementation

CodeCompass AI will be a managed web project served by a small Node HTTP server with a fully vanilla frontend. The server serves static assets and exposes a provider-independent `/api/ai/status` endpoint that reports configuration honestly; no mock AI claims will be presented. The UI uses client-side view switching and localStorage for editable demo learner state, session history, theme, and preferences. The frontend remains HTML5, CSS3, and ES6+ JavaScript with no framework, TypeScript, JSX, or utility CSS.

### Project structure

- `index.html`: application shell and semantic view containers.
- `css/style.css`: design tokens, responsive layout, component styling, light/dark themes, editor and workspace styling.
- `js/main.js`: app state, navigation, interactions, local persistence, editor behavior, and render helpers.
- `assets/images/frame-studios-logo.png`: supplied official Frame Studios logo.
- `server.js`: static file server, public health endpoint, secure AI proxy, same-origin validation, rate limiting, security headers, explicit/discovered model selection, isolated discovery cache, and redacted provider error logging.
- `package.json`: zero-dependency start script.
- `.env.example`: optional provider configuration names only.
- `public/manus-routes.json`: declared page route.

### Static hardening decisions

- Browser-originated AI POST requests are checked against `APP_ORIGIN` or the current public request origin. Originless requests remain available for command-line/server-to-server use because this checkout has no authenticated browser session layer.
- AI requests have a dedicated in-memory rate bucket; other future writes have a separate bucket. This is appropriate for the standalone single-process build but must move to a shared store before horizontal scaling.
- `AI_MODEL` is the production-preferred model selector. Optional `/models` discovery runs only when the explicit model is absent and `AI_MODEL_DISCOVERY=true`; its cache key includes provider, base URL, API-key fingerprint, and discovery policy.
- Provider failures return stable generic error codes to clients and log only request ID, provider, sanitized endpoint, model, status, and safe error text. Prompts, code, questions, credentials, and authorization values are excluded.
- Progressive hints are a frontend state machine from level 1 through level 5. Each request carries its current level, the server clamps it, and the sequence resets when the session is cleared or saved.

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
