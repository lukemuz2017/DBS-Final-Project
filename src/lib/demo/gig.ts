// Demo persona: full-time delivery driver (DoorDash + Instacart) in Koreatown, Los
// Angeles, who still edits videos when an old client calls. Paid every week, never the
// same amount, no tax withheld, a card carrying a balance and very little cushion: the
// month-to-month freelance story beside Jordan's seasonal one. All data is invented.

import type { Profile } from "../types";
import { addDays } from "../format";
import { buildHistory, HISTORY_DAYS, monthly } from "./history";

const TODAY = "2026-11-13"; // a Friday

/** Every 7 days from `first`, `count` times. */
const weekly = (first: string, count: number) => Array.from({ length: count }, (_, i) => addDays(first, 7 * i));

/** Delivery pay by month: December is the peak (holiday orders, tips), January the slump. */
const seasonal = (date: string, normal: number) => {
  const m = date.slice(5, 7);
  return m === "12" ? Math.round(normal * 1.15) : m === "01" || m === "02" ? Math.round(normal * 0.9) : normal;
};

const SIX = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
// Past payouts: DoorDash on Mondays, Instacart (Maplebear Inc) on Wednesdays (26 weeks).
const DASH_PAST = weekly("2026-05-18", 26);
const UBER_PAST = weekly("2026-05-20", 26);
const DASH_AMOUNTS = DASH_PAST.map((_, i) => 54_000 + (((i * 37) % 9) - 4) * 2_500);
const UBER_AMOUNTS = UBER_PAST.map((_, i) => 19_000 + (((i * 53) % 7) - 3) * 2_000);

export const gig: Profile = {
  slug: "gig",
  name: "Sam Okafor",
  initials: "SO",
  role: "Delivery driver and video editor",
  city: "Los Angeles",
  neighborhood: "Koreatown",
  blurb:
    "Delivers for DoorDash and shops for Instacart full-time and edits videos when an old client calls. Money lands every week, never the same amount, and most months it's just enough. The January tax bill is the one to watch.",
  profileType: "freelance",
  today: TODAY,
  timezone: "America/Los_Angeles",
  runwayTargetWeeks: 13,
  rangeConfidence: 80,

  accounts: [
    { id: "g-chk", institution: "Chase", name: "Total Checking", mask: "4471", type: "checking", tier: "operating", balanceCents: 168_000, balanceAsOf: "2026-11-13T07:40:00Z" },
    { id: "g-tax", institution: "Capital One", name: "360 Tax savings", mask: "3306", type: "savings", tier: "reserve", balanceCents: 85_000, balanceAsOf: "2026-11-13T06:10:00Z" },
    { id: "g-sav", institution: "Capital One", name: "360 Savings", mask: "3291", type: "savings", tier: "reserve", purpose: "emergency", balanceCents: 42_000, balanceAsOf: "2026-11-13T06:10:00Z" },
    { id: "g-card", institution: "Capital One", name: "Quicksilver", mask: "5521", type: "credit_card", tier: "excluded", balanceCents: -285_000, balanceAsOf: "2026-11-13T07:40:00Z", paymentDueDay: 26, paysInFull: false },
    { id: "g-car", institution: "Toyota Financial", name: "Auto loan (2019 Corolla)", mask: "8812", type: "loan", tier: "excluded", balanceCents: -740_000, balanceAsOf: "2026-11-12T22:00:00Z" },
    { id: "g-stl", institution: "Nelnet", name: "Federal student loans", mask: "0458", type: "loan", tier: "excluded", balanceCents: -2_260_000, balanceAsOf: "2026-11-12T22:00:00Z" },
  ],

  incomeStreams: [
    {
      id: "g-dash",
      name: "DoorDash",
      kind: "freelance_client",
      cadence: "weekly",
      confidence: "likely",
      amountSpreadCents: 10_000,
      payDelayNote: "Weekly payout every Monday. Busier in December, slow after New Year's.",
      taxWithheld: false,
      payments: weekly("2026-11-16", 14).map((d) => ({ expectedDate: d, amountCents: seasonal(d, 54_000) })),
      summary: "Weekly payouts, about $450–650",
    },
    {
      id: "g-uber",
      name: "Instacart",
      kind: "freelance_client",
      cadence: "weekly",
      confidence: "likely",
      amountSpreadCents: 6_000,
      payDelayNote: "Weekly payout every Wednesday (shows as Maplebear Inc), weekday grocery shops.",
      taxWithheld: false,
      payments: weekly("2026-11-18", 14).map((d) => ({ expectedDate: d, amountCents: seasonal(d, 19_000) })),
      summary: "Weekly payouts, about $130–250",
    },
    {
      id: "g-edit",
      name: "Video editing",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "likely",
      amountSpreadCents: 0,
      payDelayNote: "Music video edit booked; pays by Venmo on delivery, sometimes a week or two late.",
      taxWithheld: false,
      payments: [{ label: "Music video edit (R. Castillo)", expectedDate: "2026-12-15", earliestDate: "2026-12-11", latestDate: "2026-12-30", amountCents: 60_000 }],
      summary: "Occasional edits, $400–800 each",
    },
  ],

  recurringBills: [
    { id: "g-rent", name: "Rent: room in a 2BR, Koreatown", category: "housing", cadence: "monthly", dayOfMonth: 1, amountCents: -125_000, amountSpreadCents: 0, essential: true },
    { id: "g-ins", name: "Progressive car insurance (with rideshare)", category: "insurance", cadence: "monthly", dayOfMonth: 3, amountCents: -24_000, amountSpreadCents: 0, essential: true },
    { id: "g-spotify", name: "Spotify", category: "subscriptions", cadence: "monthly", dayOfMonth: 9, amountCents: -1_200, amountSpreadCents: 0, essential: false },
    { id: "g-car", name: "Toyota Financial (car loan)", category: "debt", cadence: "monthly", dayOfMonth: 12, amountCents: -31_000, amountSpreadCents: 0, essential: true },
    { id: "g-tmobile", name: "T-Mobile", category: "phone", cadence: "monthly", dayOfMonth: 17, amountCents: -5_500, amountSpreadCents: 0, essential: true },
    { id: "g-nelnet", name: "Nelnet student loan (income-driven)", category: "debt", cadence: "monthly", dayOfMonth: 20, amountCents: -9_500, amountSpreadCents: 0, essential: true },
    { id: "g-utils", name: "Utilities + internet share (Venmo roommate)", category: "utilities", cadence: "monthly", dayOfMonth: 24, amountCents: -7_000, amountSpreadCents: 1_500, essential: true },
    // Carries a balance: new purchases are everyday spending; the extra $75 a month is paydown.
    { id: "g-cardpay", name: "Capital One paydown", category: "debt", cadence: "monthly", dayOfMonth: 26, amountCents: -7_500, amountSpreadCents: 0, essential: true },
  ],

  plannedEvents: [
    { id: "g-brakes", name: "Brake pads + oil change", kind: "purchase", amountCents: -26_000, dueDate: "2026-11-28" },
    { id: "g-gifts", name: "Holiday gifts", kind: "gift", amountCents: -20_000, dueDate: "2026-12-19" },
    { id: "g-dmv", name: "Car registration renewal (DMV)", kind: "other", amountCents: -28_500, dueDate: "2027-01-22" },
  ],

  // Mostly gas (about $90 a week driving), groceries and food; a little on the card.
  spending: { weeklyMeanCents: 18_500, weeklySdCents: 5_000 },

  tax: {
    setAsidePct: 15,
    receivedThisPeriodCents: 826_500, // DoorDash, Instacart and edits since Sep 1 (his bank history)
    periodLabel: "Sep 1 – Dec 31, 2026",
    periodEnd: "2026-12-31",
    dueDate: "2027-01-15",
    reserveAccountId: "g-tax",
    note: "Federal and California estimated tax for Q4 2026, due Jan 15. Delivery drivers who track their mileage often set aside less than other freelancers; 15% is a rough rule of thumb, and your actual bill depends on your full-year income and deductions.",
  },

  goals: [
    { id: "g-g1", name: "Starter emergency fund", kind: "emergency_fund", targetCents: 200_000, targetDate: "2027-06-30", savedCents: 42_000, monthlyContributionCents: 0, accountId: "g-sav" },
    { id: "g-g2", name: "New tires", kind: "car", targetCents: 70_000, targetDate: "2027-03-31", savedCents: 0, monthlyContributionCents: 10_000 },
  ],

  retirement: { plan: "none", ytdContributedCents: 0, retirementAge: 67 },
  birthYear: 1998,
  payTaxes: "self",
  rules: { savingsStyle: "balanced", clientsPay: "on_time", cushionWeeks: 0.5, minWeeklySpendCents: 15_000 },

  history: [
    { label: "Started delivering full-time", date: "2024-02-01" },
    { label: "Added Instacart shops on weekdays", date: "2025-09-01" },
  ],

  transactions: buildHistory({
    seed: 41,
    today: TODAY,
    days: HISTORY_DAYS,
    fixed: [
      ...DASH_PAST.map((d, i) => ({ accountId: "g-chk", postedDate: d, amountCents: DASH_AMOUNTS[i], merchant: "DoorDash payout", category: "Gig income", incomeStreamId: "g-dash" })),
      ...UBER_PAST.map((d, i) => ({ accountId: "g-chk", postedDate: d, amountCents: UBER_AMOUNTS[i], merchant: "Maplebear Inc payroll", category: "Gig income", incomeStreamId: "g-uber" })),
      { accountId: "g-chk", postedDate: "2026-06-09", amountCents: 65_000, merchant: "Venmo: J. Whitfield (edit)", category: "Side income", incomeStreamId: "g-edit" },
      { accountId: "g-chk", postedDate: "2026-08-21", amountCents: 45_000, merchant: "Venmo: M. Ortega (edit)", category: "Side income", incomeStreamId: "g-edit" },
      { accountId: "g-chk", postedDate: "2026-10-02", amountCents: 70_000, merchant: "Venmo: R. Castillo (edit)", category: "Side income", incomeStreamId: "g-edit" },
      // Estimated tax paid from checking (short of what was owed), and small, uneven set-asides.
      { accountId: "g-chk", postedDate: "2026-06-15", amountCents: -60_000, merchant: "IRS USATAXPYMT: Q2 estimated tax", category: "Taxes" },
      { accountId: "g-chk", postedDate: "2026-09-15", amountCents: -70_000, merchant: "IRS USATAXPYMT: Q3 estimated tax", category: "Taxes" },
      ...([["2026-06-02", 10_000], ["2026-07-07", 8_000], ["2026-08-04", 10_000], ["2026-09-29", 15_000], ["2026-10-13", 10_000], ["2026-11-02", 5_000]] as const).map(([d, c]) => ({
        accountId: "g-chk", postedDate: d, amountCents: -c, merchant: "Transfer to Capital One 360 Tax savings", category: "Transfer", isInternalTransfer: true,
      })),
      ...([["2026-08-18", 10_000], ["2026-10-20", 5_000]] as const).map(([d, c]) => ({
        accountId: "g-chk", postedDate: d, amountCents: -c, merchant: "Transfer to Capital One 360 Savings", category: "Transfer", isInternalTransfer: true,
      })),
      ...monthly({ accountId: "g-chk", amountCents: -125_000, merchant: "Zelle: K. Park (rent)", category: "Rent" }, 1, SIX),
      ...monthly({ accountId: "g-chk", amountCents: -24_000, merchant: "Progressive", category: "Car insurance" }, 3, SIX),
      ...monthly({ accountId: "g-chk", amountCents: -1_200, merchant: "Spotify", category: "Subscriptions" }, 9, SIX),
      ...monthly({ accountId: "g-chk", amountCents: -31_000, merchant: "Toyota Financial Services", category: "Car loan" }, 12, SIX),
      ...monthly({ accountId: "g-chk", amountCents: -5_500, merchant: "T-Mobile", category: "Phone" }, 17, ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
      ...monthly({ accountId: "g-chk", amountCents: -9_500, merchant: "Nelnet", category: "Student loan" }, 20, ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
      ...([["2026-05-24", 6_200], ["2026-06-24", 7_400], ["2026-07-24", 8_600], ["2026-08-24", 8_900], ["2026-09-24", 7_800], ["2026-10-24", 6_500]] as const).map(([d, c]) => ({
        accountId: "g-chk", postedDate: d, amountCents: -c, merchant: "Venmo: D. Reyes (utilities + internet)", category: "Utilities",
      })),
      // Card payments: about the month's purchases plus $75 toward the old balance.
      ...([["2026-05-26", 21_000], ["2026-06-26", 24_500], ["2026-07-26", 19_500], ["2026-08-26", 26_000], ["2026-09-26", 22_500], ["2026-10-26", 23_000]] as const).map(([d, c]) => ({
        accountId: "g-chk", postedDate: d, amountCents: -c, merchant: "Capital One payment", category: "Card payment", isInternalTransfer: true,
      })),
    ],
    spend: [
      { merchant: "Chevron", category: "Gas", accountId: "g-chk", minCents: 4_000, maxCents: 5_800, perWeek: 1.8 },
      { merchant: "Food 4 Less", category: "Groceries", accountId: "g-chk", minCents: 2_000, maxCents: 5_500, perWeek: 1.3 },
      { merchant: "Tacos Leo", category: "Food", accountId: "g-chk", minCents: 800, maxCents: 1_800, perWeek: 1.5 },
      { merchant: "7-Eleven", category: "Food", accountId: "g-chk", minCents: 300, maxCents: 900, perWeek: 1.2 },
    ],
    // On the Capital One card (about $150 a month of new purchases).
    cardSpend: {
      seed: 1041,
      spend: [
        { merchant: "Amazon", category: "Shopping", accountId: "g-card", minCents: 1_200, maxCents: 4_000, perWeek: 0.4 },
        { merchant: "Target", category: "Shopping", accountId: "g-card", minCents: 1_500, maxCents: 4_500, perWeek: 0.3 },
      ],
    },
  }),
};
