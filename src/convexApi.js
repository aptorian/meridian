import { makeFunctionReference } from "convex/server";

/**
 * Typed function references to our Convex backend.
 * Using `makeFunctionReference` keeps Vite builds and CI working cleanly both
 * before and after `npx convex codegen` generates `convex/_generated/api`.
 */
export const convexApi = {
  auth: {
    signOut: makeFunctionReference("auth:signOut"),
    refreshSession: makeFunctionReference("auth:refreshSession"),
    isAuthenticated: makeFunctionReference("auth:isAuthenticated"),
    startSignInWithGoogle: makeFunctionReference("auth:startSignInWithGoogle"),
    completeSignInWithGoogle: makeFunctionReference("auth:completeSignInWithGoogle"),
  },
  planner: {
    getViewer: makeFunctionReference("planner:getViewer"),
    getPlannerState: makeFunctionReference("planner:getPlannerState"),
    upsertDayBlocks: makeFunctionReference("planner:upsertDayBlocks"),
    upsertBlock: makeFunctionReference("planner:upsertBlock"),
    deleteBlock: makeFunctionReference("planner:deleteBlock"),
    upsertNoteColumn: makeFunctionReference("planner:upsertNoteColumn"),
    upsertSettings: makeFunctionReference("planner:upsertSettings"),
    deleteTagEverywhere: makeFunctionReference("planner:deleteTagEverywhere"),
    importLocalSnapshot: makeFunctionReference("planner:importLocalSnapshot"),
  },
  googleCalendar: {
    listGoogleAccounts: makeFunctionReference("googleCalendar:listGoogleAccounts"),
    createGoogleConnectUrl: makeFunctionReference("googleCalendar:createGoogleConnectUrl"),
    redeemGoogleCalendarTicket: makeFunctionReference("googleCalendar:redeemGoogleCalendarTicket"),
    toggleCalendarSelection: makeFunctionReference("googleCalendar:toggleCalendarSelection"),
    syncRollingWindow: makeFunctionReference("googleCalendar:syncRollingWindow"),
    disconnectGoogleAccount: makeFunctionReference("googleCalendar:disconnectGoogleAccount"),
  },
};

export function getConvexUrl() {
  const raw = (import.meta.env.VITE_CONVEX_URL || "").trim();
  if (!raw || !raw.startsWith("http")) return null;
  return raw;
}
