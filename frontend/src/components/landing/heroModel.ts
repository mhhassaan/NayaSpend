import type { IconName } from "./content";

/** The sample data behind the hero dashboard. Nothing here comes from a server. */
export type MonthKey = "sep" | "oct" | "nov";
export const MONTH_ORDER: MonthKey[] = ["sep", "oct", "nov"];
export const MONTH_LABEL: Record<MonthKey, string> = { sep: "September", oct: "October", nov: "November, so far" };

export const rs = (n: number) => `Rs ${n.toLocaleString("en-US")}`;

export const LIMIT = { food: 20000, trans: 6000 };
export const PLAN = LIMIT.food + LIMIT.trans;
/** The widest the greeting can get, used to reserve its height. */
export const WIDEST_AMOUNT = "Rs 19,999";

export type LedgerRow = { name: string; category: string; amount: number; icon: IconName; incoming?: boolean };
export type Payment = { who: string; category: string; amount: number; icon: IconName; bucket?: "food" | "trans"; incoming?: boolean };

export type PayKey = "coffee" | "ride" | "groc" | "net" | "in";
export const PAYMENTS: Record<PayKey, Payment> = {
  coffee: { who: "Coffee shop", category: "Food and drink", amount: 850, icon: "cafe", bucket: "food" },
  ride: { who: "Ride", category: "Transport", amount: 640, icon: "ride", bucket: "trans" },
  groc: { who: "Grocery store", category: "Food and drink", amount: 1200, icon: "cart", bucket: "food" },
  net: { who: "Netflix", category: "Subscription", amount: 1100, icon: "stream" },
  in: { who: "Money received", category: "Received", amount: 5000, icon: "wallet", incoming: true },
};
export const CHIPS: { key: PayKey; label: string; amount: string }[] = [
  { key: "coffee", label: "Coffee", amount: "Rs 850" },
  { key: "ride", label: "Ride", amount: "Rs 640" },
  { key: "groc", label: "Groceries", amount: "Rs 1,200" },
  { key: "net", label: "Netflix", amount: "Rs 1,100" },
  { key: "in", label: "Money received", amount: "Rs 5,000" },
];
/** What plays by itself, in order, until the visitor's first touch. */
export const AUTO_PLAY: PayKey[] = ["coffee", "ride", "groc", "in"];

export const toRow = (p: Payment): LedgerRow => ({ name: p.who, category: p.category, amount: p.amount, icon: p.icon, incoming: p.incoming });

export type Month = { food: number; trans: number; recv: number; rows: LedgerRow[] };
export const PAST: Record<"sep" | "oct", Month> = {
  sep: {
    food: 17350, trans: 5100, recv: 24000,
    rows: [
      { name: "Phone plan", category: "Subscription", amount: 1500, icon: "phone" },
      { name: "Broadband", category: "Bills", amount: 3499, icon: "wifi" },
      { name: "Grocery store", category: "Food and drink", amount: 1200, icon: "cart" },
      { name: "Ride", category: "Transport", amount: 640, icon: "ride" },
    ],
  },
  oct: {
    food: 15200, trans: 4300, recv: 18500,
    rows: [
      { name: "Money received", category: "Received", amount: 5000, icon: "wallet", incoming: true },
      { name: "Gym membership", category: "Health", amount: 2500, icon: "gym" },
      { name: "Coffee shop", category: "Food and drink", amount: 850, icon: "cafe" },
      { name: "Music", category: "Subscription", amount: 500, icon: "music" },
    ],
  },
};
export const NOV_START: Month = {
  food: 10350, trans: 1640, recv: 9000,
  rows: [
    { name: "Music", category: "Subscription", amount: 500, icon: "music" },
    { name: "Gym membership", category: "Health", amount: 2500, icon: "gym" },
    { name: "Grocery store", category: "Food and drink", amount: 1200, icon: "cart" },
    { name: "Coffee shop", category: "Food and drink", amount: 850, icon: "cafe" },
  ],
};

export type MonthCopy = { name: string; /** null = greet by the visitor's clock */ caption: string | null; lead: string; bill: string; billNote: string; dateMonth: string; dateDay: string };
export const COPY: Record<MonthKey, MonthCopy> = {
  sep: { name: "Sep", caption: "Looking back", lead: "In September you ended with ", bill: "broadband was paid on the 21st", billNote: "Rs 3,499 · paid on the 21st", dateMonth: "SEP", dateDay: "21" },
  oct: { name: "Oct", caption: "Looking back", lead: "In October you ended with ", bill: "broadband was paid on the 21st", billNote: "Rs 3,499 · paid on the 21st", dateMonth: "OCT", dateDay: "21" },
  nov: { name: "Nov", caption: null, lead: "So far this month you have ", bill: "broadband is due in 3 days", billNote: "Rs 3,499 · due in 3 days", dateMonth: "NOV", dateDay: "21" },
};

/** How much of the whole plan a month used, 0 to 1. */
export const planUsed = (m: { food: number; trans: number }) => Math.min(1, (m.food + m.trans) / PLAN);
