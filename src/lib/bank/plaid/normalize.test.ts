import type { Plaid } from "plaid";
import { describe, expect, it } from "vitest";
import { accountKind, displayName, normalizeAccount, normalizeTransaction, toCents } from "./normalize";

const AS_OF = "2026-11-24T12:00:00Z";

function account(over: Partial<Plaid.AccountBase> & Pick<Plaid.AccountBase, "type" | "subtype">): Plaid.AccountBase {
  return {
    account_id: "acc-1",
    balances: { available: null, current: 1234.56, limit: null, iso_currency_code: "USD", unofficial_currency_code: null },
    mask: "0001",
    name: "Account",
    official_name: null,
    ...over,
  } as Plaid.AccountBase;
}

function txn(over: Partial<Plaid.Transaction>): Plaid.Transaction {
  return {
    transaction_id: "t-1",
    account_id: "acc-1",
    amount: 12.34,
    date: "2026-11-20",
    name: "KEY FOOD #12",
    merchant_name: "Key Food",
    pending: false,
    personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES" },
    ...over,
  } as Plaid.Transaction;
}

const ids = (id: string) => ({ "acc-1": "chk", "acc-2": "card" })[id];

describe("toCents", () => {
  it("turns 2-decimal dollars into whole cents without float error", () => {
    expect(toCents(0.29)).toBe(29);
    expect(toCents(19.99)).toBe(1999);
    expect(toCents(1234.56)).toBe(123456);
    expect(toCents(-0.07)).toBe(-7);
    expect(toCents(0)).toBe(0);
  });
});

describe("normalizeTransaction", () => {
  it("flips Plaid's sign: money out is negative in Runway", () => {
    expect(normalizeTransaction(txn({ amount: 42.5 }), ids)!.amountCents).toBe(-4250);
    expect(normalizeTransaction(txn({ amount: -1800 }), ids)!.amountCents).toBe(180_000);
  });

  it("maps the account, date, merchant and a readable category", () => {
    expect(normalizeTransaction(txn({}), ids)).toEqual({ id: "t-1", accountId: "chk", postedDate: "2026-11-20", amountCents: -1234, merchant: "Key Food", category: "Food & drink" });
  });

  it("falls back to Plaid's raw name when there's no merchant name", () => {
    expect(normalizeTransaction(txn({ merchant_name: null }), ids)!.merchant).toBe("KEY FOOD #12");
  });

  it("prefers Plaid's cleaned-up name for raw bank strings, but keeps a readable description it would shorten", () => {
    const show = (name: string, merchant_name: string | null) => displayName({ name, merchant_name });
    expect(show("POS DEBIT KEY FOOD #123 BROOKLYN", "Key Food")).toBe("Key Food");
    expect(show("SQ *BLUE BOTTLE COF", "Blue Bottle Coffee")).toBe("Blue Bottle Coffee");
    expect(show("Venmo: R. Castillo", "Venmo")).toBe("Venmo: R. Castillo");
    expect(show("Breukelen Coffee House", "Len Coffee House")).toBe("Breukelen Coffee House");
    expect(show("Transfer to SoFi Savings", "SoFi")).toBe("Transfer to SoFi Savings");
    expect(show("LADWP", "Ladwp")).toBe("LADWP");
    expect(show("Progressive", "Progressive Insurance")).toBe("Progressive Insurance");
  });

  it("skips pending transactions (they come back posted) and unknown accounts", () => {
    expect(normalizeTransaction(txn({ pending: true }), ids)).toBeNull();
    expect(normalizeTransaction(txn({ account_id: "someone-else" }), ids)).toBeNull();
  });

  it("marks card payments, savings moves and retirement contributions as transfers", () => {
    for (const detailed of ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "TRANSFER_OUT_SAVINGS", "TRANSFER_IN_SAVINGS", "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS"]) {
      const t = normalizeTransaction(txn({ personal_finance_category: { primary: detailed.split("_").slice(0, 2).join("_"), detailed } }), ids)!;
      expect(t.isInternalTransfer, detailed).toBe(true);
    }
    expect(normalizeTransaction(txn({ personal_finance_category: { primary: "LOAN_PAYMENTS", detailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" } }), ids)!.category).toBe("Card payment");
  });

  it("leaves ambiguous transfers (Venmo, account transfers) to pair matching", () => {
    const t = normalizeTransaction(txn({ personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" } }), ids)!;
    expect(t.isInternalTransfer).toBeUndefined();
  });

  it("labels transactions Plaid couldn't categorize", () => {
    expect(normalizeTransaction(txn({ personal_finance_category: null }), ids)!.category).toBe("Uncategorized");
  });
});

describe("normalizeAccount", () => {
  it("maps Plaid types to Runway types and default tiers", () => {
    expect(accountKind("depository", "checking")).toEqual({ type: "checking", tier: "operating" });
    expect(accountKind("depository", "savings")).toEqual({ type: "savings", tier: "reserve" });
    expect(accountKind("depository", "money market")).toEqual({ type: "savings", tier: "reserve" });
    expect(accountKind("credit", "credit card")).toEqual({ type: "credit_card", tier: "excluded" });
    expect(accountKind("loan", "student")).toEqual({ type: "loan", tier: "excluded" });
    expect(accountKind("investment", "ira")).toEqual({ type: "investment", tier: "long_term" });
    expect(accountKind("payroll", null)).toBeNull();
  });

  it("stores what you owe on cards and loans as negative, everything else as is", () => {
    expect(normalizeAccount(account({ type: "depository", subtype: "checking" }), { institution: "Chase", asOf: AS_OF })!.balanceCents).toBe(123_456);
    expect(normalizeAccount(account({ type: "credit", subtype: "credit card" }), { institution: "Amex", asOf: AS_OF })).toMatchObject({ balanceCents: -123_456, paysInFull: true });
    expect(normalizeAccount(account({ type: "loan", subtype: "student" }), { institution: "Nelnet", asOf: AS_OF })!.balanceCents).toBe(-123_456);
  });

  it("uses the available balance when there's no current one", () => {
    const a = account({ type: "depository", subtype: "checking", balances: { available: 50, current: null, limit: null, iso_currency_code: "USD", unofficial_currency_code: null } });
    expect(normalizeAccount(a, { institution: "Chase", asOf: AS_OF })!.balanceCents).toBe(5_000);
  });
});
