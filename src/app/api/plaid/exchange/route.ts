import { auth } from "@clerk/nextjs/server";
import { encryptToken } from "@/lib/bank/crypto";
import { plaidClient, plaidErrorCode } from "@/lib/bank/plaid/client";
import { syncConnection } from "@/lib/bank/sync";
import { createAdminClient } from "@/lib/supabase/server";

// After the user finishes Plaid Link: trade the one-time public token for an access
// token, store it encrypted (server-only table), and run the first sync. The access
// token never leaves the server; the browser only gets counts back.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { public_token?: unknown; institution?: unknown } | null;
  const publicToken = typeof body?.public_token === "string" ? body.public_token : "";
  const institution = typeof body?.institution === "string" ? body.institution.slice(0, 120) : "";
  if (!publicToken) return Response.json({ error: "Missing public_token." }, { status: 400 });

  const db = createAdminClient();
  let connectionId: string;
  try {
    const { access_token, item_id } = await plaidClient().item.exchangePublicToken({ public_token: publicToken });
    const conn = await db.from("connections").insert({ user_id: userId, provider: "plaid", provider_item_id: item_id, institution_name: institution }).select("id").single<{ id: string }>();
    if (conn.error || !conn.data) throw new Error(`save connection (${conn.error?.code ?? "no row"})`);
    connectionId = conn.data.id;
    const secret = await db.from("connection_secrets").insert({ connection_id: connectionId, user_id: userId, access_token_ciphertext: encryptToken(access_token) });
    if (secret.error) {
      await db.from("connections").delete().eq("id", connectionId);
      throw new Error(`save secret (${secret.error.code})`);
    }
  } catch (e) {
    console.error("[runway] connect failed", plaidErrorCode(e), e instanceof Error ? e.message.slice(0, 80) : "");
    return Response.json({ error: "Couldn't save the bank connection. Try again." }, { status: 502 });
  }

  // First sync. Plaid may still be gathering history, so give it a few tries; the
  // daily sync (and Refresh) picks up the rest.
  try {
    let r = await syncConnection(connectionId);
    for (let i = 0; i < 3 && r.status !== "HISTORICAL_UPDATE_COMPLETE"; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      r = await syncConnection(connectionId);
    }
    return Response.json({ connectionId, accounts: r.accounts });
  } catch {
    return Response.json({ connectionId, accounts: 0, warning: "Connected, but the first sync failed. Try Refresh in a minute." });
  }
}
