# Plan

## Core concept
Meridian is a calm, fast time-blocking planner for web and desktop (macOS & Windows) with instant live sync across devices and lightweight 2-way Google Calendar sync across multiple Google accounts. Users can connect multiple Google accounts, choose which calendars to view, and sync Meridian-planned blocks in the active rolling window (this week + next 2 weeks) while older weeks freeze cleanly into Meridian history. It is explicitly NOT trying to be a full Google Calendar client—external meetings stay read-only with clickable join links.

## Slices (1 slice = 1 focused unit of work)
- [x] **Slice 1 — Housekeeping, guardrails & quick safety/UX fixes:** Clean up repo clutter and docs, fix ESLint and add automated PR checks + Vitest tests, sanitize Notepad HTML, restrict Electron external links, fix mobile touch unlock/editing, vanishing Settings borders, drawer tag-dot deletion, and grid-line click offset.
- [ ] **Slice 2 — Modularize app & speed up interactions:** Split `src/App.jsx` into clean components, hooks, and utilities; unify the main timeline, Upcoming drawer, and tag picker; remove dead code and listener/audio leaks; isolate high-frequency hover/drag/padlock state so the whole app stops re-rendering.
- [ ] **Slice 3 — Clock-time blocks & Convex live sync:** Migrate blocks from relative slot indices to actual clock times (minutes from midnight) so changing Day Range never shifts or deletes blocks; replace Supabase with Convex for instant live sync across web and desktop, including clean Electron loopback sign-in.
- [ ] **Slice 4 — Multi-account Google Calendar connect & rolling read sync:** Connect multiple Google accounts independently of Meridian sign-in using server-only encrypted refresh tokens and automatic refresh, pick calendars per account, live-sync the rolling window (this week + next 2 weeks, plus a one-time 2-week lookback on connect) in the user's local timezone, and freeze past weeks into Meridian history once a week rolls over.
- [ ] **Slice 5 — True 2-way sync for Meridian blocks:** Let users choose a writable destination calendar (with a one-click option to create a dedicated "Meridian" calendar), sync creates/edits/deletes both ways for Meridian blocks from both the main timeline and Upcoming drawer without duplicates, and keep external Google meetings read-only with join links.

## Parking lot (cool ideas, not right now)
- All-day events banner above the timeline (mockup in progress separately)
- Editing external (non-Meridian) Google Calendar meetings directly inside Meridian
- Apple Developer signing & notarization for macOS `.dmg` builds

## Open product calls
- Confirm Google Cloud Console OAuth consent screen publishing status (Testing mode expires refresh tokens after 7 days) and redirect URIs once Convex deployment URL is created.
