import { auth } from "@clerk/nextjs/server";
import { decryptToken } from "@/lib/bank/crypto";
import { plaidClient, plaidErrorCode } from "@/lib/bank/plaid/client";
import { createAdminClient } from "@/lib/supabase/server";

// Disconnect a bank: revoke Runway's access at Plaid, then delete the connection.
// Its accounts, transactions and encrypted token go with it (on delete cascade).
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { connectionId?: unknown } | null;
  const connectionId = typeof body?.connectionId === "string" ? body.connectionId : "";
  if (!connectionId) return Response.json({ error: "Missing connectionId." }, { status: 400 });

  const db = createAdminClient();
  // Only the owner can disconnect: the lookup is scoped to this user.
  const conn = await db.from("connections").select("id").eq("id", connectionId).eq("user_id", userId).maybeSingle();
  if (conn.error || !conn.data) return Response.json({ error: "Not found." }, { status: 404 });

  const secret = await db.from("connection_secrets").select("access_token_ciphertext").eq("connection_id", connectionId).maybeSingle<{ access_token_ciphertext: string }>();
  if (secret.data) {
    try {
      await plaidClient().item.remove({ access_token: decryptToken(secret.data.access_token_ciphertext) });
    } catch (e) {
      // Still delete our copy: the user asked to disconnect.
      console.warn("[runway] item remove failed", connectionId, plaidErrorCode(e));
    }
  }
  const del = await db.from("connections").delete().eq("id", connectionId).eq("user_id", userId);
  if (del.error) return Response.json({ error: "Couldn't remove the connection." }, { status: 500 });
  return Response.json({ ok: true });
}
