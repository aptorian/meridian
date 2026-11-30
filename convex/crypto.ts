const ENCRYPTION_VERSION = "v1";
const AES_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseHexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function decodeEncryptionKeyBytes(rawKey: string): Uint8Array {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return parseHexBytes(trimmed);
  }
  let decoded: Uint8Array;
  try {
    decoded = base64ToBytes(trimmed);
  } catch {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY must be a 32-byte base64/base64url string or a 64-character hex string.",
    );
  }
  if (decoded.byteLength !== AES_KEY_BYTES) {
    throw new Error(
      `GOOGLE_TOKEN_ENCRYPTION_KEY decoded to ${decoded.byteLength} bytes; expected exactly ${AES_KEY_BYTES} bytes (256 bits).`,
    );
  }
  return decoded;
}

async function importAesKey(): Promise<CryptoKey> {
  const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!rawKey || !rawKey.trim()) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY is not configured. Generate one with `openssl rand -base64 32` and set it via `npx convex env set GOOGLE_TOKEN_ENCRYPTION_KEY <value>`.",
    );
  }
  const keyBytes = decodeEncryptionKeyBytes(rawKey);
  return await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypt a UTF-8 secret with AES-256-GCM and a fresh random 12-byte IV.
 * Format: `v1.<base64url(iv)>.<base64url(ciphertext+authTag)>`.
 */
export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await importAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(GCM_IV_BYTES));
  const plaintextBytes = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintextBytes,
  );
  return `${ENCRYPTION_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(encrypted))}`;
}

/**
 * Decrypt a secret encrypted with {@link encryptSecret}.
 */
export async function decryptSecret(encoded: string): Promise<string> {
  const parts = encoded.split(".");
  if (parts.length !== 3 || parts[0] !== ENCRYPTION_VERSION) {
    throw new Error("Encrypted secret has an unsupported or malformed format.");
  }
  const iv = base64ToBytes(parts[1]);
  if (iv.byteLength !== GCM_IV_BYTES) {
    throw new Error("Encrypted secret has an invalid IV length.");
  }
  const ciphertext = base64ToBytes(parts[2]);
  const key = await importAesKey();
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    ciphertext.buffer as ArrayBuffer,
  );
  return new TextDecoder().decode(decrypted);
}

/** Generate a cryptographically random 256-bit base64url token. */
export function generateRandomToken(numBytes = 32): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(numBytes)));
}

/** Lowercase hex SHA-256 digest. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Base64url-encoded SHA-256 digest (RFC 7636 PKCE S256). */
export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}
