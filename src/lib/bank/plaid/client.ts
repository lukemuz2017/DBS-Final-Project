// The Plaid client, for server code and scripts only (it holds the secret).
// Sandbox only for now: anything else is refused, so a stray Production key can't
// be used by accident. Never log the client, its options or a Plaid error's request:
// they include the secret. Log error codes and ids only.

import { PlaidClient, PlaidEnvironment } from "plaid";

let cached: PlaidClient | null = null;

export function plaidClient(): PlaidClient {
  if (typeof window !== "undefined") throw new Error("The Plaid client is server-only.");
  if (cached) return cached;
  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = process.env.PLAID_SECRET;
  const env = process.env.PLAID_ENV ?? "sandbox";
  if (!clientId || !secret) throw new Error("PLAID_CLIENT_ID and PLAID_SECRET must be set (see .env.example).");
  if (env !== "sandbox") throw new Error(`PLAID_ENV is "${env}". Runway only talks to Plaid Sandbox for now.`);
  cached = new PlaidClient({ environment: PlaidEnvironment.Sandbox, clientId, secret, maxRetries: 2 });
  return cached;
}

/** A Plaid error's code, safe to log (never the request or its headers). */
export function plaidErrorCode(e: unknown): string {
  const body = (e as { body?: { error_code?: string; error_type?: string } })?.body;
  if (body?.error_code) return `${body.error_type ?? "PLAID"}:${body.error_code}`;
  return e instanceof Error ? e.name : "unknown";
}
