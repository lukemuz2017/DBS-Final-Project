import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../types";
import { markInternalTransfers } from "./transfers";

const acct = (id: string, type: Account["type"]): Account => ({ id, institution: "Bank", name: id, mask: "", type, tier: "operating", balanceCents: 0, balanceAsOf: "2026-11-20T00:00:00Z" });
const ACCOUNTS = [acct("chk", "checking"), acct("sav", "savings"), acct("card", "credit_card"), acct("chk2", "checking")];
const tx = (id: string, accountId: string, postedDate: string, amountCents: number, merchant = "Something"): Transaction => ({ id, accountId, postedDate, amountCents, merchant, category: "x" });
const internal = (ts: Transaction[]) => markInternalTransfers(ts, ACCOUNTS).filter((t) => t.isInternalTransfer).map((t) => t.id).sort();

describe("markInternalTransfers", () => {
  it("pairs checking → savings (both sides)", () => {
    expect(internal([tx("o", "chk", "2026-11-10", -50_000), tx("i", "sav", "2026-11-11", 50_000)])).toEqual(["i", "o"]);
  });

  it("pairs a card payment from checking with the payment landing on the card", () => {
    expect(internal([tx("o", "chk", "2026-11-10", -88_000, "AMEX EPAYMENT"), tx("i", "card", "2026-11-12", 88_000, "Payment thank you")])).toEqual(["i", "o"]);
  });

  it("pairs checking → checking only when it reads like a transfer", () => {
    expect(internal([tx("o", "chk", "2026-11-10", -20_000, "Online transfer to CHK 2"), tx("i", "chk2", "2026-11-10", 20_000, "Deposit")])).toEqual(["i", "o"]);
    expect(internal([tx("o", "chk", "2026-11-10", -20_000, "Key Food"), tx("i", "chk2", "2026-11-10", 20_000, "Halden Media LLC")])).toEqual([]);
  });

  it("never pairs a card purchase with a deposit of the same amount", () => {
    expect(internal([tx("buy", "card", "2026-11-10", -5_000, "Key Food"), tx("in", "sav", "2026-11-10", 5_000, "Interest")])).toEqual([]);
  });

  it("needs equal amounts, two different accounts and at most 3 days apart", () => {
    expect(internal([tx("o", "chk", "2026-11-10", -50_000), tx("i", "sav", "2026-11-10", 49_999)])).toEqual([]);
    expect(internal([tx("o", "chk", "2026-11-10", -50_000), tx("i", "chk", "2026-11-10", 50_000, "transfer")])).toEqual([]);
    expect(internal([tx("o", "chk", "2026-11-10", -50_000), tx("i", "sav", "2026-11-14", 50_000)])).toEqual([]);
  });

  it("uses each transaction once, pairing the closest dates", () => {
    const ts = [tx("o1", "chk", "2026-11-10", -10_000), tx("o2", "chk", "2026-11-12", -10_000), tx("i1", "sav", "2026-11-12", 10_000)];
    expect(internal(ts)).toEqual(["i1", "o1"].sort()); // o1 is first by date and i1 is within 3 days
    expect(markInternalTransfers(ts, ACCOUNTS).find((t) => t.id === "o2")!.isInternalTransfer).toBeUndefined();
  });

  it("ignores accounts that aren't the user's", () => {
    expect(internal([tx("o", "chk", "2026-11-10", -50_000), tx("i", "elsewhere", "2026-11-10", 50_000, "transfer")])).toEqual([]);
  });

  it("keeps transfers Plaid already flagged, and never changes amounts", () => {
    const flagged = { ...tx("v", "chk", "2026-11-10", -7_000), isInternalTransfer: true };
    const out = markInternalTransfers([flagged, tx("x", "chk", "2026-11-11", -300)], ACCOUNTS);
    expect(out[0]).toBe(flagged);
    expect(out.map((t) => t.amountCents)).toEqual([-7_000, -300]);
  });
});
