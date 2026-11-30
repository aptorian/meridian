import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const http = httpRouter();

/**
 * Note: `@convex-dev/auth` v2 automatically mounts the Google sign-in OAuth
 * callback route at `/oauth/google/callback` via the `authGoogle` component's
 * `httpPrefix: "/oauth/google"` in `convex/convex.config.ts`.
 *
 * This router handles the separate multi-account Google Calendar OAuth callback
 * at `GET /google/callback`.
 */
http.route({
  path: "/google/callback",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const code = url.searchParams.get("code") ?? undefined;
    const state = url.searchParams.get("state") ?? undefined;
    const error = url.searchParams.get("error") ?? undefined;

    const result = await ctx.runAction(
      internal.googleCalendar.completeGoogleConnect,
      { code, state, error },
    );

    if (result.returnUrl) {
      const target = new URL(result.returnUrl);
      target.searchParams.delete("calendar_connected");
      target.searchParams.delete("calendar_ticket");
      target.searchParams.delete("calendar_error");
      if (result.ok && result.ticket) {
        target.searchParams.set("calendar_ticket", result.ticket);
      } else {
        target.searchParams.set(
          "calendar_error",
          result.error || "connect_failed",
        );
      }
      return new Response(null, {
        status: 302,
        headers: { Location: target.toString() },
      });
    }

    return new Response(
      "This Google Calendar connection link is invalid or has expired. Please return to Meridian and try again.",
      {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      },
    );
  }),
});

export default http;
