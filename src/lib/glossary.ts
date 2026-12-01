// Plain-language explanations shown in hover pop-ups. One place, so the
// wording stays consistent and is easy to edit.

export const GLOSSARY = {
  cashToday: {
    title: "Cash today",
    body: "+ Checking\n+ Savings (emergency fund, goals, general)\n− Owed on cards you pay in full (already spent)\n= Cash today\n\nNot counted: Tax savings (set aside for the IRS), investments, retirement accounts and loans: you can't (or shouldn't) spend them this week.",
  },
  runway: {
    title: "Cash Runway",
    body: "How many weeks your cash would last if no more money came in.\n\nCash today\n÷ Weekly burn (essential bills + usual everyday spending)\n= Weeks of Cash Runway\n\nTarget: Set in Money rules. The usual advice is 3–6 months.",
  },
  burn: {
    title: "Weekly burn",
    body: "Essential bills averaged per week, plus your usual everyday spending. Things marked non-essential (like a gym membership) and transfers to your own savings aren't included.",
  },
  nextIn: {
    title: "Next money in",
    body: "The next payment Runway expects, in the expected case.",
  },
  nextBill: {
    title: "Next big bill",
    body: "The next bill or planned expense over $500. Moving money to your own savings doesn't count as a bill.",
  },
  lowestAhead: {
    title: "Lowest checking balance ahead",
    body: "The lowest your checking account gets in the next 12 weeks if everything arrives on time at the expected amount. Savings isn't included, because bills come out of checking.",
  },
  likely: {
    title: "Expected case",
    body: "Everything arrives on its expected date at its expected amount.",
  },
  cautious: {
    title: "Low case",
    body: "A careful “if things go a bit wrong” view, not the worst case: income comes at its latest likely date and at the low end, bills run high, and spending runs above average.",
  },
  good: {
    title: "High case",
    body: "Things go a bit right: income comes early and at the high end, and bills and spending run low.",
  },
  range: {
    title: "The range",
    body: "Low case: Every Likely payment at its latest date and lowest amount, and everyday spending a bit above your average.\n\nHigh case: The opposite: income early and high, spending low.\n\nThe band widens the further out you look and around payments that could arrive late.",
  },
  otherExpenses: {
    title: "Other expenses (est.)",
    body: "Counted: Everything you buy that isn't a bill or a planned one-off, by debit or card: groceries, gas, coffee, rides.\n\nNot counted: Bills, one-off plans, and card payments (they just move money to the card).\n\nHow it's estimated: Your weekly average from recent spending (worked out from your bank once one is connected). It runs higher in the low case.",
  },
  payYourself: {
    title: "Safe to spend",
    body: "What you can spend each week on everyday things: groceries, gas, going out.\n\nHow it's figured: The most you can spend each week while checking stays above your cushion for the next 12 weeks, in the low case (the expected case if all your income is Certain).\n\nAlready covered: Bills, taxes, planned expenses and the Payday Plan's transfers.\n\nThis week: Everyday spending since Monday, counted the same way as your usual weekly spending.",
  },
  windfall: {
    title: "Payday Plan",
    body: "A split for each upcoming client payment, in your order (Money rules → Payment Preferences). Each step takes up to its amount:\n• Tax set-aside: no one withholds it for you\n• Bills & everyday spending: what checking needs in the low case\n• Emergency fund: when Cash Runway is under target\n• Retirement: if the expected case can afford it\n• Goals: up to each month's pace\n\nExtra: Whatever's left stays in checking.",
  },
  splitOrder: {
    title: "Payment Preferences",
    body: "How it works: Each client payment fills these steps from the top, each up to its amount. When a payment runs out, the steps below wait for the next one. Whatever's left stays in checking.\n\nYour order: Your savings style sets a starting order and amounts; drag or edit to make it yours. Splits you've accepted keep their amounts.",
  },
  monthlyCashFlow: {
    title: "Monthly cash flow",
    body: "Projected: An average month over the next 12 weeks, in the expected case. Income is after the tax set-aside on untaxed income.\n\nHistorical: What actually came in and went out over the last 6 months, from your bank transactions. Income is after estimated tax paid.",
  },
  moneyRules: {
    title: "Money rules",
    body: "Your cash-flow policy: how hard the Payday Plan saves, your Cash Runway target, taxes, retirement, and how much cushion stays in checking. Runway only moves money checking can spare, and Push hard pauses itself when cash gets tight. Planning settings, not financial advice.",
  },
  plaidSandbox: {
    title: "Bank data from Plaid",
    body: "This demo's balances and transactions were pulled from Plaid's test bank (Plaid Sandbox) and read the same way a real connection is: transfers between your own accounts and card payments are found and left out of income and spending. It's sample data; no real bank is connected.",
  },
  paydayAssumed: {
    title: "Assumes the Payday Plan",
    body: "These numbers assume you follow the Payday Plan: tax set aside from each client payment the day it lands, plus the suggested buffer, retirement and goal moves. Runway never moves money; if you skip a step, checking will run higher than shown and your savings lower.",
  },
  retirementOutlook: {
    title: "Long-term outlook",
    body: "Where saving at today's rate leads, in today's dollars.\n\nReturns after inflation: Low 3% · Expected 5% · High 7% a year.\n\n“Need”: About 80% of today's income each year. Social Security covers about 40% from 67, and savings can pay out about 4% a year, so you need 25× the gap. Retiring before 67 means savings also cover the years until Social Security starts.\n\nRough rules of thumb for planning, not investment advice.",
  },
  retirementSelf: {
    title: "Retirement without an employer",
    body: "Freelancers can open their own plan. Both lower this year's taxes.\n\nSEP IRA: About 20% of net self-employment profit, up to $72,000 in 2026.\n\nSolo 401(k): Adds up to $24,500 on top, which helps at lower incomes.",
  },
  soloVsSep: {
    title: "Solo 401(k) vs SEP IRA",
    body: "Both are for the self-employed.\n\nSolo 401(k): You contribute as the employee (up to $24,500) and the employer (about 20% of profit), so it allows more at the same income. A little more paperwork.\n\nSEP IRA: Simpler: about 20% of profit.\n\nCompare with a tax professional.",
  },
  retirementEmployer: {
    title: "Workplace 401(k)",
    body: "An employer match is part of your pay. Contributing at least enough to get the full match is the most common first step. Contributions come out before tax, so each $1 you add costs less than $1 of take-home pay.",
  },
  refundPlan: {
    title: "Refund plan",
    body: "Your loan refund is what's left after tuition, and it has to last until the next one. This shows how far it stretches after bills, and what that leaves to spend each week.",
  },
  borrowedMoney: {
    title: "Borrowed-money check",
    body: "Money you borrow costs interest from the day it's paid out (8.07% for 2026-27 federal grad loans, often more for private ones), while savings earn far less. If cash would sit unused at the next refund, borrowing less next time is usually cheaper than holding it.",
  },
  taxEarmark: {
    title: "Set aside for taxes",
    body: "Your tax savings account is earmarked: it pays your estimated taxes and nothing else. It isn't counted in your Cash Runway or offered to cover other bills.",
  },
  cardsOwed: {
    title: "Owed on cards",
    body: "What you owe on cards you pay in full. It's already spent, so it isn't counted in your Cash Runway, and the forecast pays it out of checking on the due date. A payment you've already made is taken off, even before the card shows it.",
  },
  checklistHelp: {
    title: "The Checklist",
    body: "Payday Plan splits you accepted, until the moves are made.\n\nWaiting for payment: The money hasn't arrived yet.\n\nReady to move: It landed. Make the moves at your bank and tick them off, or skip one (the money stays in checking). Until you do, the forecast assumes you make them tomorrow.\n\nDone: Moves made in the last 30 days.\n\nRunway never moves money itself.",
  },
  checklistHelpDemo: {
    title: "The Checklist",
    body: "Payday Plan splits you accepted become transfers.\n\nWaiting for payment: The money hasn't arrived yet.\n\nReady to approve: It landed. Approve each transfer (or all of them), or decline one and the money stays in checking. The forecast assumes approved transfers go through.\n\nDone: Transfers from the last 30 days.\n\nNothing moves until you approve it.",
  },
  forecastHelp: {
    title: "Reading the Cash Forecast",
    body: "Each tile is one week: T+1W is next week, T+12W is twelve weeks out. The number is the lowest your balance gets that week, in the expected case. In the chart, the line is the expected case and the shaded band runs from a low case (income late, bills high) to a high case.",
  },
  goalsHelp: {
    title: "Reading Goals",
    body: "Saved: What's in the goal's account (or what you entered).\n\nTimeline: Today → your target date, with where your current pace lands (shaded when that's late).\n\nPlanned: Per month over the next 12 weeks: the Payday Plan's moves into the goal's account plus recurring transfers. It assumes you follow the plan.\n\nNeeded: Per month to reach the target by its date.",
  },
  whyPinches: {
    title: "Why it pinches",
    body: "Loans pay tuition first, and only the leftover reaches you, once a quarter. The weeks before each refund are the tightest of the term, especially over winter break.",
  },
  scopeChecking: {
    title: "Checking only",
    body: "Bills and everyday spending come out of checking, so this view shows when you'd need to move money. A dip that savings can cover is flagged “Move money”.",
  },
  scopeCash: {
    title: "Checking + savings",
    body: "Your whole cash cushion: checking and savings counted together, so moving money between them doesn't change it. Investments and retirement accounts are left out, because selling takes time, values drop, and early withdrawals can cost taxes and penalties.",
  },
  window: {
    title: "Two-week window",
    body: "The lowest checking balance during these two weeks. Big number: expected case. Small numbers: low case to high case. The bar shows where the expected case sits, and the thin line marks $0.",
  },
  ok: { title: "On track", body: "Checking stays above about a week of spending, even in the low case." },
  tight: { title: "Tight", body: "Checking stays positive, but with less than about a week of spending to spare in the low case." },
  short: { title: "Move money", body: "Checking could dip below $0 in the low case, but your savings can cover it. Move money over a few days before, and you're fine." },
  shortfall: { title: "Short", body: "Even moving all your savings wouldn't cover the low case. Time to shift a planned expense, chase an invoice, or find extra income." },
  certain: { title: "Certain", body: "Counted in every case, at its exact amount and date. Use it for paychecks and refunds that always arrive. If the amount or date can vary, mark it Likely." },
  likelyIncome: { title: "Likely", body: "Counted in the expected and high cases, and in the low case at its latest date and lowest amount." },
  noTax: { title: "No tax withheld", body: "Nobody takes tax out of this income, so part of it is owed later. Runway counts it toward your quarterly estimated tax." },
  estimatedTax: {
    title: "Quarterly estimated tax",
    body: "If no employer withholds your tax, the IRS (and most states) expect payments four times a year: Apr 15, Jun 15, Sep 15 and Jan 15. Runway estimates the amount from your set-aside rate.",
  },
  spending: { title: "Spending money", body: "The account bills and day-to-day spending come out of. This is what the 12-week forecast tracks." },
  buffer: { title: "Buffer", body: "Savings you'd move into checking to cover a dip. It's counted in your cash and runway, but not in the checking forecast." },
  longTerm: { title: "Long-term", body: "Investments and retirement accounts. Not counted as cash: selling takes time, the value can drop, and early withdrawals can cost taxes and penalties." },
  notCounted: { title: "Not counted", body: "Credit cards and loans. Card purchases count as everyday spending when you make them, and what you owe on a card you pay in full comes out of checking on its due date. Loan payments are in Recurring bills." },
  suggestedMove: {
    title: "Suggested move",
    body: "A transfer between your own accounts that keeps checking above $0 in the low case. Runway never moves money itself; you make the transfer.",
  },
  onPace: { title: "On pace", body: "Saved so far plus your monthly amount reaches the target by the date you set." },
  lowCaseSpending: {
    title: "Spending confidence",
    body: "The low case assumes you spend a bit more than your weekly average. Standard plans for a slightly heavy week; Cautious plans for a heavier one, so the low line sits a little lower and dips show up sooner.",
  },
  refilling: {
    title: "Refilling",
    body: "Your Cash Runway is under its target, so the Payday Plan puts money into your emergency fund before any other goal, until runway is back on target.",
  },
  behindPace: { title: "Behind pace", body: "At your current monthly amount you'd miss the date. The note shows what it would take per month." },
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;
