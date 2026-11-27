import { auth } from "@clerk/nextjs/server";
import { plaidClient, plaidErrorCode } from "@/lib/bank/plaid/client";
import { HISTORY_DAYS } from "@/lib/bank/sync";

// Starts Plaid Link for the signed-in user. The Link token is short-lived and only
// lets the browser open Plaid's window; it never grants access to bank data.
export async function POST() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    const { link_token } = await plaidClient().link.createToken({
      user: { client_user_id: userId },
      client_name: "Runway",
      products: ["transactions"],
      country_codes: ["US"],
      language: "en",
      transactions: { days_requested: HISTORY_DAYS },
    });
    return Response.json({ link_token });
  } catch (e) {
    console.error("[runway] link token failed", plaidErrorCode(e));
    return Response.json({ error: "Couldn't start the bank connection. Try again." }, { status: 502 });
  }
}
