# Meridian

A time-blocking web and desktop app. Horizontal timeline for desktop, vertical for mobile.

## Stack
- React 19 + Vite 7
- Convex + `@convex-dev/auth` v2 (live cross-device sync, Google Auth, server-side multi-account Google Calendar sync)
- No component library — custom inline styles + shared `src/index.css`
- DOMPurify for Notepad HTML sanitization
- Vitest + jsdom for unit tests
- Electron 40 for desktop builds (Windows + macOS)
- Deployed on Vercel at `meridian.aptorian.com`

## Architecture
- `src/App.jsx` — slim top-level orchestrator (~390 lines), switches cleanly between offline localStorage mode and live Convex mode
- `src/components/ConvexMeridianBridge.jsx` — reactive Convex queries/mutations, web + Electron loopback OAuth, and rolling-window calendar sync triggers
- `src/components/` — `TopBar`, `Timeline`, `CalendarEventPopover`, `TagPopover`, `NotepadArea`, `NotepadColumn`, `UpcomingDrawer`, `QuoteBar`, `SettingsPanel`
- `src/hooks/useBlockEditing.js` — shared pointer-based (mouse + touch) block create/resize/reorder/rename/tag logic used by both the main timeline and Upcoming Drawer
- `src/utils/` — `time.js` (clock-time `startMin`/`endMin` + legacy slot migration + rolling sync window), `lanes.js` (clustered overlap lanes), `sanitize.js` (DOMPurify), `sound.js` (shared audio pool), `storage.js`, `convexBackend.test.js`
- `convex/` — `schema.ts`, `auth.ts`, `convex.config.ts`, `calendarTime.ts` (timezone-safe event projection + DST handling), `redirectPolicy.ts`, `crypto.ts` (AES-256-GCM token encryption), `planner.ts`, `googleCalendar.ts`, `googleCalendarDb.ts`, `http.ts`, `SETUP.md`
- `electron/main.js` + `electron/preload.cjs` — frameless window, strict URL allowlist, RFC 8252 `127.0.0.1` loopback OAuth server, deep-link fallback, update checks

## Key Concepts
- **Blocks**: `{ id, title, startMin, endMin, colorIndex, tagId, updatedAt }` stored in absolute minutes from midnight (15-min increments) so changing Day Range never shifts or deletes blocks. Legacy `{ startSlot, endSlot }` blocks migrate automatically on load.
- **Tags**: user-created categories with color assignment; deleting a tag snapshots its color and clears `tagId` across all dates.
- **Themes**: `light` (default), `dark` (with `default`, `coolMineral`, `warmDesert`, `mutedBotanical` variants), `ink`.
- **Lock mode**: long-press padlock (1020ms unlock, 194ms lock) using Pointer events (mouse + touch). Isolated inside `TopBar.jsx` so animations never re-render the timeline.
- **Notepad**: per-tag sanitized `contentEditable` columns, slash commands (`/1`–`/3`, `/todo`, `/bullet`, `/number`, `/quote`, `/divider`), shared audio pool, flushes pending saves on blur/unmount/`beforeunload`.
- **Multi-account Google Calendar sync**: decoupled from Meridian sign-in. Users can connect multiple Google accounts (encrypted server-only refresh tokens with automatic refresh + `reconnect_required` handling), pick calendars per account, live-sync the rolling window (Monday of current week + next 2 weeks, plus a one-time 2-week lookback on first connect), and let rolled-over past weeks freeze into Meridian history. External events stay read-only with clickable join links.

## Environment Variables
See `.env.example` and `convex/SETUP.md`:
- Frontend (`.env.local` / Vercel / GitHub Actions): `VITE_CONVEX_URL` (plus optional `VITE_ALLOWED_HOSTS` for Tailscale Vite dev access)
- Convex dashboard env vars: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY`, `SITE_URL`, `CONVEX_SITE_URL` (plus optional `GOOGLE_CALENDAR_CLIENT_ID`/`SECRET` if using a separate OAuth client)

## CI/CD & Releases
- **PR CI** (`.github/workflows/ci.yml`): runs `npm ci`, `npm run lint`, `npm run typecheck:convex`, `npm test`, `npm run build`
- **Vercel**: auto-deploys from `main`
- **GitHub Actions** (`.github/workflows/release.yml`): `v*` tag → verifies `VITE_CONVEX_URL` is set → builds macOS `.dmg` + Windows `.exe` → GitHub Release
- **DO NOT build desktop apps locally** — push a `v*` tag and let CI handle desktop artifacts

## Dev Commands
- `npm run dev` — Vite dev server (`http://localhost:5173`)
- `npm run lint` — ESLint
- `npm test` — Vitest unit tests
- `npm run build` — Production build
- `npm run dev:electron` — Electron + Vite concurrently
