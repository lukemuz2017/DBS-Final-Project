// Encrypts bank access tokens before they're stored (connection_secrets), so a leaked
// database alone can't be used to read anyone's bank. AES-256-GCM: a fresh random IV
// per token, and the auth tag makes any tampering fail loudly on decrypt.
// The key (32 random bytes, base64) lives only in BANK_TOKEN_KEY. Server code only.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFrom(base64?: string): Buffer {
  const key = Buffer.from(base64 ?? process.env.BANK_TOKEN_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("BANK_TOKEN_KEY must be 32 random bytes, base64-encoded.");
  return key;
}

/** Plain token → base64(iv | tag | ciphertext). */
export function encryptToken(token: string, keyBase64?: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(keyBase64), iv);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decryptToken(stored: string, keyBase64?: string): string {
  const raw = Buffer.from(stored, "base64");
  if (raw.length <= IV_BYTES + TAG_BYTES) throw new Error("Stored token is damaged.");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(keyBase64), raw.subarray(0, IV_BYTES));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}
