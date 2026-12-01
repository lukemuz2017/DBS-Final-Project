// Demo persona: freelance photographer in Crown Heights, Brooklyn. Weddings
// carry May–October; winter is holiday mini-sessions, brand and editorial work,
// slow-paying invoices, and the January estimated-tax bill. All data is invented.

import type { Profile } from "../types";
import { addDays } from "../format";
import { buildHistory, HISTORY_DAYS, monthly } from "./history";

const TODAY = "2026-11-13";

export const freelance: Profile = {
  slug: "freelance",
  name: "Jordan Ellis",
  initials: "JE",
  role: "Freelance photographer",
  city: "New York",
  neighborhood: "Crown Heights, Brooklyn",
  blurb:
    "Weddings from May to October, brand and editorial shoots year-round. Wedding season just ended, so the winter runs on smaller jobs and invoices that pay when they pay.",
  profileType: "freelance",
  today: TODAY,
  timezone: "America/New_York",
  runwayTargetWeeks: 17,
  rangeConfidence: 80,

  accounts: [
    { id: "f-chk", institution: "Chase", name: "Total Checking", mask: "2290", type: "checking", tier: "operating", balanceCents: 1_460_000, balanceAsOf: "2026-11-13T08:02:00Z" },
    { id: "f-tax", institution: "Marcus", name: "Tax savings", mask: "5512", type: "savings", tier: "reserve", balanceCents: 480_000, balanceAsOf: "2026-11-13T05:30:00Z" },
    { id: "f-emg", institution: "Ally", name: "Emergency fund", mask: "8834", type: "savings", tier: "reserve", purpose: "emergency", balanceCents: 320_000, balanceAsOf: "2026-11-09T05:30:00Z" },
    { id: "f-goals", institution: "Ally", name: "Goals savings", mask: "8851", type: "savings", tier: "reserve", purpose: "goals", balanceCents: 0, balanceAsOf: "2026-11-09T05:30:00Z" },
    { id: "f-sep", institution: "Fidelity", name: "SEP IRA", mask: "7140", type: "investment", tier: "long_term", balanceCents: 1_460_000, balanceAsOf: "2026-11-12T22:00:00Z" },
    { id: "f-bh", institution: "B&H Payboo", name: "Gear financing", mask: "6620", type: "loan", tier: "excluded", balanceCents: -189_000, balanceAsOf: "2026-11-12T22:00:00Z" },
    { id: "f-card", institution: "Amex", name: "Blue Business Cash", mask: "1007", type: "credit_card", tier: "excluded", balanceCents: -88_000, balanceAsOf: "2026-11-13T08:02:00Z", paymentDueDay: 22, paysInFull: true },
  ],

  incomeStreams: [
    {
      id: "f-minis",
      name: "Holiday mini-sessions",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "certain",
      amountSpreadCents: 0,
      taxWithheld: false,
      payments: [
        { label: "Mini-sessions, Prospect Park (Nov 22)", expectedDate: "2026-11-23", amountCents: 90_000 },
        { label: "Mini-sessions, Fort Greene (Nov 29)", expectedDate: "2026-11-30", amountCents: 75_000 },
        { label: "Mini-sessions, studio (Dec 6)", expectedDate: "2026-12-07", amountCents: 75_000 },
      ],
      summary: "Family portrait mini-sessions, paid at booking: three weekends",
    },
    {
      id: "f-corner",
      name: "Corner & Co.",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "likely",
      amountSpreadCents: 0,
      payDelayNote: "Net-45 invoice sent Nov 10 for the holiday campaign. Usually pays 1–3 weeks late.",
      taxWithheld: false,
      payments: [{ label: "Corner & Co. holiday campaign", expectedDate: "2027-01-06", earliestDate: "2026-12-29", latestDate: "2027-01-23", amountCents: 450_000 }],
      summary: "$4,500 brand campaign, invoiced net-45",
    },
    {
      id: "f-halden",
      name: "Halden Magazine",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "likely",
      amountSpreadCents: 15_000,
      payDelayNote: "Pays net-30, often a week or two late.",
      taxWithheld: false,
      payments: [
        { label: "Halden Magazine (October feature)", expectedDate: "2026-12-02", earliestDate: "2026-11-30", latestDate: "2026-12-16", amountCents: 180_000 },
        { label: "Halden Magazine (January issue)", expectedDate: "2027-01-20", earliestDate: "2027-01-15", latestDate: "2027-02-05", amountCents: 140_000 },
      ],
      summary: "Editorial assignments, $1,400–1,800 each",
    },
    {
      id: "f-lindell",
      name: "Lindell Coffee",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "likely",
      amountSpreadCents: 0,
      payDelayNote: "Spring lookbook shoot booked for Jan 14; 50% deposit, balance on delivery.",
      taxWithheld: false,
      payments: [
        { label: "Lindell Coffee lookbook (deposit)", expectedDate: "2027-01-08", earliestDate: "2027-01-06", latestDate: "2027-01-15", amountCents: 140_000 },
        { label: "Lindell Coffee lookbook (balance)", expectedDate: "2027-01-29", earliestDate: "2027-01-26", latestDate: "2027-02-12", amountCents: 140_000 },
      ],
      summary: "$2,800 spring lookbook, half up front",
    },
    {
      id: "f-brightline",
      name: "Wedding retainers",
      kind: "freelance_client",
      cadence: "irregular",
      confidence: "likely",
      amountSpreadCents: 30_000,
      payDelayNote: "Couples who got engaged over the holidays book in January. One signed contract so far.",
      taxWithheld: false,
      payments: [
        { label: "2027 wedding retainer (Nguyen–Brooks)", expectedDate: "2027-01-12", earliestDate: "2027-01-08", latestDate: "2027-01-20", amountCents: 150_000 },
      ],
      summary: "2027 wedding retainers, $1,200–1,800 each",
    },
    {
      id: "f-stock",
      name: "Stocksy licensing",
      kind: "freelance_client",
      cadence: "monthly",
      confidence: "likely",
      amountSpreadCents: 6_000,
      taxWithheld: false,
      payments: [
        { expectedDate: "2026-12-15", amountCents: 14_000 },
        { expectedDate: "2027-01-15", amountCents: 14_000 },
      ],
      summary: "Stock licensing royalties, about $140 a month",
    },
  ],

  recurringBills: [
    { id: "f-rent", name: "Rent: 1BR, Crown Heights", category: "housing", cadence: "monthly", dayOfMonth: 1, amountCents: -285_000, amountSpreadCents: 0, essential: true },
    { id: "f-health", name: "NY State of Health (Silver plan)", category: "health", cadence: "monthly", dayOfMonth: 1, amountCents: -68_000, amountSpreadCents: 0, essential: true },
    { id: "f-omny", name: "OMNY transit", category: "transport", cadence: "monthly", dayOfMonth: 1, amountCents: -13_200, amountSpreadCents: 0, essential: true },
    { id: "f-gearins", name: "Gear insurance (Hill & Usher)", category: "business", cadence: "monthly", dayOfMonth: 3, amountCents: -4_500, amountSpreadCents: 0, essential: true },
    { id: "f-studio", name: "Studio share, Gowanus", category: "business", cadence: "monthly", dayOfMonth: 5, amountCents: -40_000, amountSpreadCents: 0, essential: true },
    { id: "f-spectrum", name: "Spectrum internet", category: "phone", cadence: "monthly", dayOfMonth: 8, amountCents: -7_000, amountSpreadCents: 0, essential: true },
    { id: "f-adobe", name: "Adobe Creative Cloud", category: "business", cadence: "monthly", dayOfMonth: 10, amountCents: -7_000, amountSpreadCents: 0, essential: true },
    { id: "f-bh", name: "B&H gear financing", category: "debt", cadence: "monthly", dayOfMonth: 12, amountCents: -21_000, amountSpreadCents: 0, essential: true },
    { id: "f-coned", name: "Con Edison", category: "utilities", cadence: "monthly", dayOfMonth: 16, amountCents: -9_500, amountSpreadCents: 2_000, essential: true },
    { id: "f-pixieset", name: "Pixieset + website", category: "business", cadence: "monthly", dayOfMonth: 18, amountCents: -2_600, amountSpreadCents: 0, essential: false },
    { id: "f-visible", name: "Visible phone", category: "phone", cadence: "monthly", dayOfMonth: 20, amountCents: -4_500, amountSpreadCents: 0, essential: true },
  ],

  plannedEvents: [
    { id: "f-gear", name: "Batteries, cards & backup drive", kind: "purchase", amountCents: -26_000, dueDate: "2026-12-03" },
    { id: "f-flight", name: "Flights home to Phoenix", kind: "travel", amountCents: -42_000, dueDate: "2026-12-20" },
  ],

  // Everything he buys, debit or Amex (about $750/month goes on the card).
  spending: { weeklyMeanCents: 32_000, weeklySdCents: 10_000 },

  tax: {
    setAsidePct: 30,
    receivedThisPeriodCents: 1_442_000,
    periodLabel: "Sep 1 – Dec 31, 2026",
    periodEnd: "2026-12-31",
    dueDate: "2027-01-15",
    reserveAccountId: "f-tax",
    note: "Federal, New York State and NYC estimated tax for Q4 2026 (IRS Form 1040-ES and NY IT-2105), all due Jan 15. 30% of untaxed income is a common rule of thumb for NYC freelancers; your actual bill depends on your full-year income.",
  },

  goals: [
    { id: "f-g1", name: "Emergency fund: 4 months of costs", kind: "emergency_fund", targetCents: 1_800_000, targetDate: "2027-10-31", savedCents: 320_000, monthlyContributionCents: 0, accountId: "f-emg" },
    { id: "f-g2", name: "Replace the Z6 II body", kind: "other", targetCents: 250_000, targetDate: "2027-04-30", savedCents: 0, monthlyContributionCents: 0, accountId: "f-goals" },
  ],

  retirement: {
    plan: "sep_ira",
    accountId: "f-sep",
    ytdContributedCents: 300_000,
    estNetProfitCents: 6_800_000, // about $68k net profit for 2026
    retirementAge: 67,
    // 10% of each after-tax client payment, moved a day or so after it lands. $3,000 so far in 2026.
    contributions: [
      { date: "2026-01-13", amountCents: 24_500, source: "you" },
      { date: "2026-02-10", amountCents: 10_000, source: "you" },
      { date: "2026-03-20", amountCents: 15_000, source: "you" },
      { date: "2026-04-28", amountCents: 12_000, source: "you" },
      { date: "2026-05-26", amountCents: 21_000, source: "you" },
      { date: "2026-06-16", amountCents: 24_000, source: "you" },
      { date: "2026-06-30", amountCents: 23_000, source: "you" },
      { date: "2026-07-14", amountCents: 25_000, source: "you" },
      { date: "2026-07-28", amountCents: 22_000, source: "you" },
      { date: "2026-08-11", amountCents: 23_000, source: "you" },
      { date: "2026-08-25", amountCents: 25_000, source: "you" },
      { date: "2026-09-22", amountCents: 21_500, source: "you" },
      { date: "2026-10-07", amountCents: 19_500, source: "you" },
      { date: "2026-10-20", amountCents: 12_500, source: "you" },
      { date: "2026-10-28", amountCents: 18_000, source: "you" },
      { date: "2026-11-10", amountCents: 4_000, source: "you" },
    ],
  },
  birthYear: 1992,
  payTaxes: "self",
  rules: { savingsStyle: "balanced", clientsPay: "1_2_weeks_late", cushionWeeks: 1, minWeeklySpendCents: 25_000 },

  history: [
    { label: "Went full-time freelance", date: "2023-03-01" },
    { label: "Wedding season ended", date: "2026-10-24" },
  ],

  transactions: buildHistory({
    seed: 23,
    today: TODAY,
    days: HISTORY_DAYS,
    fixed: [
      // Wedding season (May–Aug): finals land, then 30% to tax savings and 10% of the
      // after-tax amount to the SEP IRA a day later (the dates in retirement.contributions).
      ...([
        ["2026-05-25", 300_000, "Alvarez", 90_000, 21_000],
        ["2026-06-15", 340_000, "Nguyen–Price", 102_000, 24_000],
        ["2026-06-29", 330_000, "Haddad", 99_000, 23_000],
        ["2026-07-13", 360_000, "Brennan–Cole", 108_000, 25_000],
        ["2026-07-27", 310_000, "Iyer", 93_000, 22_000],
        ["2026-08-10", 330_000, "Morales–Kim", 99_000, 23_000],
        ["2026-08-24", 360_000, "Feld", 108_000, 25_000],
      ] as const).flatMap(([d, amt, couple, tax, sep]) => [
        { accountId: "f-chk", postedDate: d, amountCents: amt, merchant: `Stripe: ${couple} wedding (final)`, category: "Client payment", incomeStreamId: "f-brightline" },
        { accountId: "f-chk", postedDate: addDays(d, 1), amountCents: -tax, merchant: "Transfer to Marcus Tax savings", category: "Transfer", isInternalTransfer: true },
        { accountId: "f-chk", postedDate: addDays(d, 1), amountCents: -sep, merchant: "Transfer to Fidelity SEP IRA", category: "Transfer", isInternalTransfer: true },
      ]),
      { accountId: "f-chk", postedDate: "2026-06-22", amountCents: 180_000, merchant: "Halden Media LLC", category: "Client payment", incomeStreamId: "f-halden" },
      { accountId: "f-chk", postedDate: "2026-08-17", amountCents: 160_000, merchant: "Halden Media LLC", category: "Client payment", incomeStreamId: "f-halden" },
      { accountId: "f-chk", postedDate: "2026-07-06", amountCents: 150_000, merchant: "Stripe: 2027 wedding retainer", category: "Client payment" },
      { accountId: "f-chk", postedDate: "2026-08-03", amountCents: 150_000, merchant: "Stripe: 2027 wedding retainer", category: "Client payment" },
      { accountId: "f-chk", postedDate: "2026-07-22", amountCents: 95_000, merchant: "Stripe: Ledger & Co. team headshots", category: "Client payment" },
      ...([["2026-05-30", 65_000], ["2026-06-08", 65_000], ["2026-06-20", 72_000], ["2026-07-19", 65_000], ["2026-08-02", 72_000], ["2026-08-30", 65_000]] as const).map(([d, c]) => ({
        accountId: "f-chk", postedDate: d, amountCents: c, merchant: "Pixieset: engagement session", category: "Client payment",
      })),
      { accountId: "f-chk", postedDate: "2026-06-15", amountCents: -280_000, merchant: "IRS + NY DTF: Q2 estimated tax", category: "Taxes" },
      ...([["2026-05-22", 88_000], ["2026-06-22", 101_000], ["2026-07-22", 94_000], ["2026-08-22", 107_000]] as const).map(([d, c]) => ({
        accountId: "f-chk", postedDate: d, amountCents: -c, merchant: "Amex payment", category: "Card payment", isInternalTransfer: true,
      })),
      { accountId: "f-chk", postedDate: "2026-09-21", amountCents: 310_000, merchant: "Stripe: Okoye–Lin wedding (final)", category: "Client payment", incomeStreamId: "f-brightline" },
      { accountId: "f-chk", postedDate: "2026-10-06", amountCents: 280_000, merchant: "Stripe: Ramos wedding (final)", category: "Client payment", incomeStreamId: "f-brightline" },
      { accountId: "f-chk", postedDate: "2026-10-19", amountCents: 180_000, merchant: "Halden Media LLC", category: "Client payment", incomeStreamId: "f-halden" },
      { accountId: "f-chk", postedDate: "2026-10-27", amountCents: 260_000, merchant: "Stripe: Park–Adeyemi wedding (final)", category: "Client payment", incomeStreamId: "f-brightline" },
      { accountId: "f-chk", postedDate: "2026-11-09", amountCents: 60_000, merchant: "Pixieset: mini-session deposits", category: "Client payment", incomeStreamId: "f-minis" },
      ...monthly({ accountId: "f-chk", amountCents: 13_800, merchant: "Stocksy United", category: "Royalties", incomeStreamId: "f-stock" }, 15, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
      { accountId: "f-chk", postedDate: "2026-09-22", amountCents: -93_000, merchant: "Transfer to Marcus Tax savings", category: "Transfer", isInternalTransfer: true },
      { accountId: "f-chk", postedDate: "2026-10-07", amountCents: -84_000, merchant: "Transfer to Marcus Tax savings", category: "Transfer", isInternalTransfer: true },
      { accountId: "f-chk", postedDate: "2026-10-28", amountCents: -78_000, merchant: "Transfer to Marcus Tax savings", category: "Transfer", isInternalTransfer: true },
      { accountId: "f-chk", postedDate: "2026-09-15", amountCents: -310_000, merchant: "IRS + NY DTF: Q3 estimated tax", category: "Taxes" },
      ...monthly({ accountId: "f-chk", amountCents: -285_000, merchant: "Rent: Bedford Ave LLC", category: "Rent" }, 1, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]),
      ...monthly({ accountId: "f-chk", amountCents: -68_000, merchant: "NY State of Health: Fidelis Care", category: "Health insurance" }, 1, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]),
      ...monthly({ accountId: "f-chk", amountCents: -40_000, merchant: "Gowanus Light Studio share", category: "Studio" }, 5, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]),
      ...monthly({ accountId: "f-chk", amountCents: -7_000, merchant: "Adobe", category: "Software" }, 10, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]),
      ...monthly({ accountId: "f-chk", amountCents: -21_000, merchant: "B&H Payboo financing", category: "Gear" }, 12, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]),
      ...monthly({ accountId: "f-chk", amountCents: -8_100, merchant: "Con Edison", category: "Utilities" }, 16, ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
      { accountId: "f-chk", postedDate: "2026-10-22", amountCents: -112_000, merchant: "Amex payment", category: "Card payment", isInternalTransfer: true },
      { accountId: "f-chk", postedDate: "2026-09-22", amountCents: -96_000, merchant: "Amex payment", category: "Card payment", isInternalTransfer: true },
      ...([["2026-09-22", 21_500], ["2026-10-07", 19_500], ["2026-10-20", 12_500], ["2026-10-28", 18_000], ["2026-11-10", 4_000]] as const).map(([d, c]) => ({
        accountId: "f-chk", postedDate: d, amountCents: -c, merchant: "Transfer to Fidelity SEP IRA", category: "Transfer", isInternalTransfer: true,
      })),
    ],
    spend: [
      { merchant: "Key Food", category: "Groceries", accountId: "f-chk", minCents: 1_800, maxCents: 6_500, perWeek: 1.4 },
      { merchant: "Breukelen Coffee House", category: "Coffee", accountId: "f-chk", minCents: 500, maxCents: 1_100, perWeek: 2.8 },
      { merchant: "Lyft", category: "Rides", accountId: "f-chk", minCents: 1_600, maxCents: 4_200, perWeek: 0.7 },
      { merchant: "Bodega", category: "Food", accountId: "f-chk", minCents: 600, maxCents: 1_800, perWeek: 2 },
    ],
    // On the Amex (paid in full each month from checking).
    cardSpend: {
      seed: 1023,
      spend: [
        { merchant: "Trader Joe's", category: "Groceries", accountId: "f-card", minCents: 3_500, maxCents: 8_000, perWeek: 1 },
        { merchant: "Uber Eats", category: "Food", accountId: "f-card", minCents: 2_500, maxCents: 4_500, perWeek: 1 },
        { merchant: "B&H Photo", category: "Gear", accountId: "f-card", minCents: 4_000, maxCents: 18_000, perWeek: 0.5 },
        { merchant: "Amazon", category: "Shopping", accountId: "f-card", minCents: 1_500, maxCents: 7_000, perWeek: 0.6 },
      ],
    },
  }),
};
