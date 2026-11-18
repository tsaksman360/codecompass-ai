# CodeCompass AI

CodeCompass AI is a vanilla HTML, CSS, and JavaScript adaptive programming mentor interface for Frame Studios. It is designed around the principle “Guide, don’t just give answers,” with a dashboard, guided mentor workspace, practice library, learning history, concepts atlas, and learner settings.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env` only if you want to configure a live AI provider.
3. From this folder, run `npm start`.
4. Open `http://localhost:3000`.

The app works in guided demo mode without provider credentials. In that mode, it clearly labels the mentor as a demo and does not pretend that generated responses are live AI. To enable a real OpenAI-compatible provider, set `AI_PROVIDER`, `AI_BASE_URL` (for example, `https://api.openai.com/v1`), `AI_API_KEY`, and `AI_MODEL` in the server environment. The browser calls `/api/ai/mentor`; the server keeps the key private and forwards the request to the configured provider.

## Structure

`index.html` contains the accessible application shell and all primary views. `css/style.css` contains the responsive design system, brand tokens, light/dark themes, editor styling, and component styles. `js/main.js` contains navigation, local learner preferences, session interactions, export behavior, and provider-status handling. `server.js` serves the frontend, loads optional `.env` values, reports provider status, and provides the secure provider-independent mentor endpoint. The official supplied Frame Studios asset is preserved at `assets/images/frame-studios-logo.png` and is cropped with CSS only when displayed in the compact rail.

The interface uses localStorage for the editable learner name, theme, and saved demo sessions. A production deployment should replace those browser-only records with authenticated server persistence.
