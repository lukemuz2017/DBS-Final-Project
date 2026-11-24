import { auth } from "@clerk/nextjs/server";
import { syncConnection } from "@/lib/bank/sync";
import { createAdminClient } from "@/lib/supabase/server";

// "Refresh": sync the signed-in user's own bank connections now.
export async function POST() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { data, error } = await createAdminClient().from("connections").select("id").eq("user_id", userId).neq("status", "disconnected");
  if (error) return Response.json({ error: "Couldn't load your connections." }, { status: 500 });
  let failed = 0;
  for (const c of (data ?? []) as { id: string }[]) {
    try {
      await syncConnection(c.id);
    } catch {
      failed++;
    }
  }
  return Response.json({ synced: (data ?? []).length - failed, failed });
}
