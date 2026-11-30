# Meridian Convex Backend Setup

This checklist lists the environment variables and Google Cloud Console settings needed to run Meridian's Convex backend (live sync, Google sign-in via `@convex-dev/auth` v2, and multi-account Google Calendar sync).

## 1. Create / link your Convex deployment

From the repository root:

```bash
npx convex dev
```

This creates (or connects to) your Convex deployment and prints two URLs:
- **Deployment URL** (`CONVEX_CLOUD_URL`, e.g. `https://your-slug-123.convex.cloud`) — put this in your frontend `.env` as `VITE_CONVEX_URL`.
- **HTTP Actions URL** (`CONVEX_SITE_URL`, e.g. `https://your-slug-123.convex.site`) — Convex sets this automatically inside your deployment.

## 2. Configure Google Cloud Console

In your Google Cloud project:

1. **Enable APIs:** Enable the **Google Calendar API** (`calendar-json.googleapis.com`).
2. **OAuth Consent Screen:**
   - Add scopes: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, `https://www.googleapis.com/auth/calendar.events.readonly`.
   - **Important:** While the consent screen is in **Testing** mode, Google expires refresh tokens after 7 days (users will see "Reconnect required"). Move the app to **Production** (or configure as an **Internal** Workspace app) for long-lived calendar refresh tokens.
3. **OAuth 2.0 Client ID (Web application):**
   Add **both** Authorized Redirect URIs (replace `<YOUR_CONVEX_SITE_URL>` with your deployment's `https://....convex.site` URL):
   - `<YOUR_CONVEX_SITE_URL>/oauth/google/callback` — Meridian account sign-in (`@convex-dev/auth` Google component)
   - `<YOUR_CONVEX_SITE_URL>/google/callback` — Multi-account Google Calendar connection

*(You can use a single Google OAuth Web client for both, or two separate clients if you want sign-in and calendar sync separated.)*

## 3. Set Convex environment variables

Generate a 32-byte encryption key for Google Calendar refresh tokens:

```bash
openssl rand -base64 32
```

Then set the environment variables on your Convex deployment (dev and prod):

```bash
# Required for Meridian Google sign-in (@convex-dev/auth)
npx convex env set AUTH_GOOGLE_ID "<your-google-client-id>"
npx convex env set AUTH_GOOGLE_SECRET "<your-google-client-secret>"

# Required for multi-account Google Calendar sync
# (Can be the same client ID/secret as above, or a dedicated Google OAuth client)
npx convex env set GOOGLE_CALENDAR_CLIENT_ID "<your-calendar-client-id>"
npx convex env set GOOGLE_CALENDAR_CLIENT_SECRET "<your-calendar-client-secret>"

# Required: 32-byte base64 or 64-char hex key for AES-256-GCM refresh token encryption
npx convex env set GOOGLE_TOKEN_ENCRYPTION_KEY "<output-from-openssl-rand>"

# Required for production web redirects (comma-separated if you have multiple web origins)
# Local dev origins (http://localhost:5173) and Electron loopback (http://127.0.0.1:<port>/callback)
# are allowed automatically.
npx convex env set SITE_URL "https://your-meridian-web-app.example.com"
```

### Environment variable reference

| Variable | Purpose | Required |
| --- | --- | --- |
| `AUTH_GOOGLE_ID` | Google OAuth Client ID for Meridian sign-in | Yes |
| `AUTH_GOOGLE_SECRET` | Google OAuth Client Secret for Meridian sign-in | Yes |
| `GOOGLE_CALENDAR_CLIENT_ID` | Google OAuth Client ID for Calendar sync (falls back to `AUTH_GOOGLE_ID` if unset) | Recommended |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | Google OAuth Client Secret for Calendar sync (falls back to `AUTH_GOOGLE_SECRET` if unset) | Recommended |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | 32-byte base64 or 64-char hex AES-256-GCM key for encrypting refresh tokens at rest | Yes (for Calendar sync) |
| `SITE_URL` | Allowed web app origin(s) for OAuth redirects (e.g. `https://app.example.com`) | Yes (for web prod) |
| `CONVEX_SITE_URL` | Convex HTTP Actions base URL (`https://<slug>.convex.site`) | Set automatically by Convex |

## 4. Verify codegen and typechecking

```bash
npx convex codegen --typecheck enable
```
