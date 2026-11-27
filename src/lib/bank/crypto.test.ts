import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken } from "./crypto";

const KEY = randomBytes(32).toString("base64");
const OTHER = randomBytes(32).toString("base64");
const TOKEN = "access-sandbox-not-a-real-token"; // fake, and not token-shaped (the commit guard blocks those)

describe("bank token encryption", () => {
  it("round-trips", () => {
    expect(decryptToken(encryptToken(TOKEN, KEY), KEY)).toBe(TOKEN);
  });

  it("never stores the token in the clear, and encrypts the same token differently each time", () => {
    const a = encryptToken(TOKEN, KEY);
    expect(Buffer.from(a, "base64").toString("utf8")).not.toContain("access-sandbox");
    expect(encryptToken(TOKEN, KEY)).not.toBe(a);
  });

  it("refuses the wrong key and tampered data", () => {
    const stored = encryptToken(TOKEN, KEY);
    expect(() => decryptToken(stored, OTHER)).toThrow();
    const raw = Buffer.from(stored, "base64");
    raw[raw.length - 1] ^= 1;
    expect(() => decryptToken(raw.toString("base64"), KEY)).toThrow();
  });

  it("refuses a key that isn't 32 bytes", () => {
    expect(() => encryptToken(TOKEN, randomBytes(16).toString("base64"))).toThrow(/32 random bytes/);
  });
});
