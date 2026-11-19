export type IconName = "cafe" | "cal" | "cart" | "cloud" | "gym" | "inbox" | "lock" | "music" | "phone" | "ride" | "stream" | "wallet" | "wifi";

/** One purchase the hero feed plays through. `food` purchases draw down the food plan. */
export type Purchase = { name: string; category: string; amount: number; icon: IconName; merchant: string; food: boolean };

export const PURCHASES: Purchase[] = [
  { name: "Coffee and lunch", category: "Food and drink", amount: 850, icon: "cafe", merchant: "Coffee shop", food: true },
  { name: "Ride", category: "Transport", amount: 640, icon: "ride", merchant: "Ride", food: false },
  { name: "Groceries", category: "Food and drink", amount: 1200, icon: "cart", merchant: "Grocery store", food: true },
  { name: "Streaming", category: "Subscription", amount: 1100, icon: "stream", merchant: "Streaming", food: false },
  { name: "Music", category: "Subscription", amount: 500, icon: "music", merchant: "Music", food: false },
  { name: "Broadband", category: "Bills", amount: 3499, icon: "wifi", merchant: "Broadband", food: false },
  { name: "Gym membership", category: "Health", amount: 2500, icon: "gym", merchant: "Gym", food: false },
  { name: "Phone plan", category: "Subscription", amount: 1500, icon: "phone", merchant: "Phone plan", food: false },
];
/** What the dashboard list shows before the first payment arrives, newest first. */
export const INITIAL_ROWS: Purchase[] = [PURCHASES[7], PURCHASES[6], PURCHASES[5], PURCHASES[4]];
export const FOOD_PLAN = { limit: 20000, left: 7600, floor: 1500 };

export const formatRs = (n: number) => `Rs ${n.toLocaleString("en-US")}`;

export const WORRIES = [
  { question: "How much went to food?", amount: "Rs 12,400", before: "Can’t remember", after: "Right there, by category" },
  { question: "How much went to bills?", amount: "Rs 9,800", before: "Somewhere in the inbox", after: "Every bill, totalled" },
  { question: "And groceries?", amount: "Rs 15,300", before: "No idea", after: "Sorted as it happens" },
  { question: "Which subscriptions renew this month?", amount: "Rs 5,600", before: "Lost track", after: "One list, with dates" },
  { question: "Is a free trial about to bill?", amount: "2 days", before: "Usually too late", after: "Flagged before it bills" },
] as const;
/** The subscriptions total counts up as it comes into focus. */
export const COUNT_UP_WORRY = 3;

export type ChipLead = { icon: IconName } | { npi: true } | { ring: true } | { date: { month: string; day: number } } | { countdown: true };
type Chip = { lead: ChipLead; title?: string; sub?: string };

export const CHAPTERS: { title: string; text: string; before: string; now: string; chips: Chip[] }[] = [
  { title: "Every purchase, captured.", text: "Read from the NayaPay emails you already get. Nothing to type.", before: "Scrolling your inbox", now: "One transaction list",
    chips: [{ lead: { npi: true }, title: "NayaPay email", sub: "Payment sent" }, { lead: { icon: "cafe" }, title: "Coffee and lunch", sub: "Rs 850" }] },
  { title: "Sorted for you.", text: "Rules do the sorting. Fix a merchant once and it is remembered.", before: "Guessing the total", now: "A total per category",
    chips: [{ lead: { icon: "cafe" }, title: "Food and drink", sub: "Rs 4,970" }, { lead: { icon: "ride" }, title: "Transport", sub: "Rs 640" }, { lead: { icon: "phone" }, title: "Subscriptions", sub: "Rs 2,600" }] },
  { title: "A plan you can follow.", text: "A limit per category, and a bar that moves with every purchase.", before: "A surprise at month end", now: "Live progress",
    chips: [{ lead: { ring: true }, title: "Food plan", sub: "Rs 7,600 left" }, { lead: { icon: "cart" }, title: "Groceries", sub: "On track" }] },
  { title: "Bills, in the picture.", text: "A calendar of what is due, with repeats shown as expected.", before: "Missed due dates", now: "A calendar of what is next",
    chips: [{ lead: { date: { month: "NOV", day: 21 } }, title: "Broadband bill", sub: "Due in 3 days" }, { lead: { icon: "cal" }, title: "Bills this month", sub: "3 saved" }] },
  { title: "Subscriptions and free trials, found.", text: "Recurring charges, listed with the next date. A trial is flagged before it bills.", before: "Surprise charges", now: "One list, with dates",
    chips: [{ lead: { icon: "stream" }, title: "Streaming trial", sub: "Cancel before it bills" }, { lead: { countdown: true } }] },
  { title: "Older months too.", text: "Import a CSV. Duplicates are lined up for you to review, never double-counted.", before: "A gap in your history", now: "Full months, no doubles",
    chips: [{ lead: { icon: "cloud" }, title: "Statement imported", sub: "March to October" }, { lead: { icon: "lock" }, title: "No doubles", sub: "Review lined up" }] },
];

export type BentoArt = { image: string } | { kind: "subs" | "trial" | "ring" };
export type BentoTile = {
  title: string; desc: string; art: BentoArt; facts: string[];
  more?: { title: string; text: string; bullets: string[] };
  size?: "big" | "full"; bar?: boolean;
};
export const BENTO: BentoTile[] = [
  { size: "big", art: { image: "capture-tall" }, title: "Your inbox. Already on it.", desc: "NayaPay transaction emails become transactions through read-only Gmail access.",
    facts: ["Read-only Gmail access", "NayaPay emails only", "Unreadable ones wait for review"] },
  { art: { kind: "subs" }, title: "Every subscription, one list.", desc: "What repeats, when, and what it adds up to.", facts: ["Next renewal date", "Total per month and year", "Mark one as ended"],
    more: { title: "Subscriptions", text: "See what repeats, how often, and the total it adds up to.", bullets: ["Monthly and yearly totals", "Next date for each one", "Ended ones leave your upcoming list"] } },
  { art: { kind: "trial" }, title: "Catch a free trial before it bills.", desc: "Trial authorisations are flagged and listed.", facts: ["Authorisation spotted", "Days left shown", "Stays until you decide"],
    more: { title: "Free trials", text: "NayaPay sends an authorisation when you put a card on a free trial. NayaSpend spots it.", bullets: ["Listed with the days left", "Stays on your list until you decide", "Cancelled ones are cleared"] } },
  { art: { image: "categories" }, title: "A place for every purchase.", desc: "Sorted automatically, fixed in a tap.", facts: ["Rules sort most purchases", "Fix a merchant once", "Search and filters"],
    more: { title: "Day by day", text: "Today and yesterday first, with search and filters.", bullets: ["Change a category once, it is remembered", "Totals per category update at once", "Find any purchase by name or amount"] } },
  { art: { image: "budget-progress" }, bar: true, title: "A plan you can follow.", desc: "Category budgets with live progress.", facts: ["A limit per category", "A bar that moves", "A nudge when close"],
    more: { title: "Plan the month", text: "One plan with each category underneath.", bullets: ["Set a limit per category", "See what is left as you spend", "A quiet nudge when one runs close"] } },
  { art: { image: "bills-due" }, title: "Bills in the picture.", desc: "A calendar of what is due.", facts: ["Saved dates, filled dots", "Expected repeats, hollow", "Room made before the day"],
    more: { title: "Bills", text: "Saved due dates show as filled dots, expected repeats as hollow ones.", bullets: ["Every bill on one calendar", "Repeats shown before they land", "Plan ahead for the heavy weeks"] } },
  { art: { kind: "ring" }, title: "A little clarity, live.", desc: "One sentence about your month, then the detail.", facts: ["What is left in the plan", "The next bill", "Tabs for days and bills"],
    more: { title: "Your dashboard", text: "What is left, what is next, and the everyday things.", bullets: ["Plan, bills and trials at a glance", "Tabs for categories, days and bills", "Updates as each email arrives"] } },
  { art: { image: "statement-upload" }, title: "Bring a statement.", desc: "Import a CSV and review doubles.", facts: ["CSV import", "Doubles lined up", "Never double-counted"],
    more: { title: "Dedup review", text: "An email and a statement can describe the same purchase.", bullets: ["Pick which one to keep", "Or confirm they are two purchases", "Older months fill in too"] } },
  { art: { image: "share-month" }, title: "Share your month.", desc: "A summary card, amounts hidden.", facts: ["Amounts hidden by default", "Show them if you choose", "One tidy summary card"],
    more: { title: "Share", text: "Send the shape of your month without the numbers.", bullets: ["Amounts stay hidden unless you show them", "One card, ready to send", "Nothing is shared without you"] } },
  { size: "full", art: { image: "privacy-lock" }, title: "Yours to change, any time.", desc: "Light or dark, and the controls for your own data.", facts: ["Light or dark", "Export as CSV or JSON", "Delete your data"],
    more: { title: "Account", text: "Your data stays under your control.", bullets: ["Disconnect Gmail, sign out other devices", "Forget a remembered category", "Export everything, or delete it"] } },
];

export const FAQS = [
  { q: "Is this NayaPay?", a: "No. NayaSpend is an independent companion, not affiliated with NayaPay. It only organises your own spending records.", points: ["Independent of NayaPay", "Works from your own records", "No access to your NayaPay account"] },
  { q: "How does it get my transactions?", a: "From the NayaPay emails you already receive, read through Gmail with read-only access. Or import a CSV, or log one by hand.", points: ["Read-only Gmail", "NayaPay emails only", "CSV and manual entry also work"] },
  { q: "Can it send or delete my email?", a: "No. Access is read-only. It looks for NayaPay transaction emails and cannot send, edit or delete anything.", points: ["Read-only access", "Nothing is sent or edited", "Disconnect any time"] },
  { q: "How are subscriptions and free trials found?", a: "Repeated charges from one merchant become a subscription with the next date. A card authorisation from a free trial is flagged so it does not surprise you.", points: ["Repeats become subscriptions", "The next date is shown", "Trials flagged in days"] },
  { q: "What if I do not use Gmail?", a: "Upload a NayaPay CSV statement, or log a purchase by hand. Everything else works the same.", points: ["Upload a CSV statement", "Log purchases by hand", "Same plan, bills and totals"] },
  { q: "How are purchases sorted?", a: "Rules sort most of them. For unusual ones NayaSpend suggests a category and you confirm. Fix a merchant once and it remembers.", points: ["Rules sort most purchases", "You confirm unusual ones", "Merchants are remembered"] },
  { q: "What if a purchase appears twice?", a: "An email and a statement can describe the same purchase. Dedup review lines them up and you choose which to keep.", points: ["Email and statement can overlap", "Lined up side by side", "You choose what to keep"] },
  { q: "Can I leave and take my data?", a: "Any time. Disconnect Gmail, export everything as CSV or JSON, or delete your data from the Account page.", points: ["Export as CSV or JSON", "Disconnect Gmail", "Delete everything"] },
] as const;
