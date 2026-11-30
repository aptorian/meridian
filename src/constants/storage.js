export const DEFAULT_HOURS_START = 6;
export const DEFAULT_HOURS_END = 22;
export const SLOT_MINUTES = 15;
export const UPCOMING_DAYS_COUNT = 5;

export const STORAGE_KEY = "timeblock-blocks";
export const NOTES_KEY = "timeblock-notes";
export const MUTE_KEY = "timeblock-muted";
export const TAGS_KEY = "timeblock-tags";
export const THEME_KEY = "timeblock-theme";
export const DARK_VARIANT_KEY = "timeblock-dark-variant";
export const HOURS_KEY = "timeblock-hours";
export const QUOTE_CATEGORIES_KEY = "timeblock-quote-categories";
export const FROZEN_CALENDAR_KEY = "timeblock-frozen-calendar-events";
export const OFFLINE_DIRTY_KEY = "timeblock-offline-dirty";
export const LAST_CLOUD_USER_KEY = "timeblock-last-cloud-user";
export const CALENDAR_OAUTH_SECRET_KEY = "meridian-calendar-oauth-secret";

export const isElectron = typeof window !== "undefined" && !!window.electronAPI;
export const isMacElectron = isElectron && window.electronAPI.platform === "darwin";
export const isWinElectron = isElectron && window.electronAPI.platform === "win32";
export const userPlatform =
  typeof navigator !== "undefined"
    ? /Win/.test(navigator.platform)
      ? "windows"
      : /Mac/.test(navigator.platform)
        ? "mac"
        : "other"
    : "other";
