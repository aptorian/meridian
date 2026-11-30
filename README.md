# Meridian

A calm, minimalist time-blocking planner for web and desktop (macOS & Windows). Horizontal timeline on desktop, vertical timeline on mobile, with per-tag rich-text notepads, upcoming days drawer, live cross-device sync, and multi-account Google Calendar integration.

## Development

```bash
npm install
npm run dev          # Vite web app (http://localhost:5173)
npm run dev:electron # Electron desktop app + Vite
npm test             # Run unit tests (Vitest)
npm run lint         # ESLint
npm run build        # Production web build
```

## Configuration

Copy `.env.example` to `.env.local` and fill in your deployment values. The app also runs completely offline without any backend configuration using `localStorage`.

See [docs/plan.md](docs/plan.md) for the current architecture roadmap and [CLAUDE.md](CLAUDE.md) for detailed repo conventions.
