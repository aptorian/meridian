import { ConvexError } from "convex/values";

const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

function isValidLoopbackPort(port: string): boolean {
  if (!/^\d{1,5}$/.test(port)) return false;
  const num = Number(port);
  return Number.isInteger(num) && num >= 1024 && num <= 65535;
}

/**
 * Returns the list of allowed bare web origins derived from `SITE_URL`
 * (supports comma-separated origins) plus local Vite dev origins.
 */
export function getAllowedRedirectOrigins(): string[] {
  const origins = new Set<string>(DEV_ORIGINS);
  const rawSiteUrl = process.env.SITE_URL;
  if (rawSiteUrl) {
    for (const part of rawSiteUrl.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          !parsed.username &&
          !parsed.password
        ) {
          origins.add(parsed.origin);
        }
      } catch {
        // Ignore malformed SITE_URL entries rather than crashing module load.
      }
    }
  }
  return Array.from(origins);
}

/**
 * Validates whether `rawUrl` is safe to redirect back to after an OAuth flow:
 * - Either matches an allowed web origin (`SITE_URL` / localhost dev)
 * - Or matches Electron's RFC 8252 loopback server: `http://127.0.0.1:<port>/callback`
 */
export function isAllowedReturnUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return false;
  }

  if (getAllowedRedirectOrigins().includes(parsed.origin)) {
    return true;
  }

  // Electron loopback callback (RFC 8252): http://127.0.0.1:<ephemeral-port>/callback
  if (
    parsed.protocol === "http:" &&
    parsed.hostname === "127.0.0.1" &&
    isValidLoopbackPort(parsed.port) &&
    parsed.pathname === "/callback" &&
    parsed.search === "" &&
    parsed.hash === ""
  ) {
    return true;
  }

  return false;
}

export function assertAllowedReturnUrl(rawUrl: string): string {
  if (!isAllowedReturnUrl(rawUrl)) {
    throw new ConvexError(
      `Redirect URL "${rawUrl}" is not allowed. Configure SITE_URL or use an Electron http://127.0.0.1:<port>/callback URL.`,
    );
  }
  return new URL(rawUrl).toString();
}
