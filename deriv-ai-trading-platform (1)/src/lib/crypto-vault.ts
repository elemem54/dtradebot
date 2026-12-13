import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // 96-bit IV recommended by NIST for AES-GCM
const AUTH_TAG_BYTES = 16; // 128-bit GCM authentication tag
const PAYLOAD_VERSION = "v1";

/**
 * Derives a 256-bit (32-byte) encryption key for AES-256-GCM.
 * In production, set DERIV_TOKEN_SECRET (e.g. `openssl rand -hex 32`).
 * Falls back to ENCRYPTION_SECRET or a deterministic SHA-256 key derived from DATABASE_URL
 * so local/sandbox environments work out-of-the-box without crashing.
 */
function getVaultKey(): Buffer {
  const rawSecret =
    process.env.DERIV_TOKEN_SECRET?.trim() ||
    process.env.ENCRYPTION_SECRET?.trim() ||
    `nexus-deriv-quant60-vault::${process.env.DATABASE_URL || "default-dev-key"}`;

  // If user supplied a 64-char hex key (32 bytes), decode directly; otherwise SHA-256 hash to 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(rawSecret)) {
    return Buffer.from(rawSecret, "hex");
  }
  return createHash("sha256").update(rawSecret, "utf8").digest();
}

export function isCustomVaultSecretConfigured(): boolean {
  return Boolean(
    process.env.DERIV_TOKEN_SECRET?.trim() ||
      process.env.ENCRYPTION_SECRET?.trim()
  );
}

/**
 * Encrypts a plaintext Deriv API token using AES-256-GCM.
 * Format: v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>
 */
export function encryptDerivToken(plainToken: string): string {
  const clean = plainToken.trim();
  if (!clean) {
    throw new Error("Cannot encrypt an empty Deriv API token");
  }

  const key = getVaultKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  const encrypted = Buffer.concat([
    cipher.update(clean, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    PAYLOAD_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

/**
 * Decrypts and verifies an AES-256-GCM encrypted Deriv API token.
 * Throws if the ciphertext or GCM authentication tag has been tampered with,
 * or if DERIV_TOKEN_SECRET changed.
 */
export function decryptDerivToken(encryptedPayload: string): string {
  const parts = encryptedPayload.split(":");
  if (parts.length !== 4 || parts[0] !== PAYLOAD_VERSION) {
    throw new Error("Unsupported or corrupted encrypted token format");
  }

  const [, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(cipherB64, "base64");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error("Invalid AES-256-GCM IV or authentication tag length");
  }

  const key = getVaultKey();
  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}

/**
 * Masks a token for safe client UI display (never leaks raw token).
 */
export function maskDerivToken(plainToken: string): string {
  const clean = plainToken.trim();
  if (clean.length <= 4) return "••••••••";
  return `••••••••${clean.slice(-4)}`;
}
