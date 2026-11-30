export type IconName = "cafe" | "cal" | "cart" | "cloud" | "gym" | "inbox" | "lock" | "music" | "phone" | "ride" | "stream" | "wallet" | "wifi";

export const WORRIES = [
  { question: "How much went to food?", amount: "Rs 12,400", before: "Can’t remember", after: "Right there, by category" },
  { question: "How much went to bills?", amount: "Rs 9,800", before: "Somewhere in the inbox", after: "Every bill, totalled" },
  { question: "And groceries?", amount: "Rs 15,300", before: "No idea", after: "Sorted as it happens" },
  { question: "Which subscriptions renew this month?", amount: "Rs 5,600", before: "Lost track", after: "One list, with dates" },
  { question: "Is a free trial about to bill?", amount: "2 days", before: "Usually too late", after: "Flagged before it bills" },
] as const;
/** The subscriptions total counts up as it comes into focus. */
export const COUNT_UP_WORRY = 3;

/** The tour: six single-accent cards. `bold` is the statement, `rest` the one line after it; `art` names the tour-n illustration. */
export const TOUR_CARDS = [
  { label: "Capture", bold: "Every purchase, captured.", rest: "Read from the NayaPay emails you already get.", art: "tour-1", width: 313 },
  { label: "Sorting", bold: "Sorted for you.", rest: "Rules do the sorting. Fix a merchant once and it is remembered.", art: "tour-2", width: 509 },
  { label: "Plans", bold: "A plan you can follow.", rest: "A limit per category and a bar that moves with every purchase.", art: "tour-3", width: 511 },
  { label: "Bills", bold: "Bills, in the picture.", rest: "A calendar of what is due, repeats shown as expected.", art: "tour-4", width: 444 },
  { label: "Subscriptions", bold: "Subscriptions and free trials, found.", rest: "Each with its next date. A trial is flagged before it bills.", art: "tour-5", width: 476 },
  { label: "History", bold: "Older months too.", rest: "Import a CSV. Duplicates are lined up to review, never double-counted.", art: "tour-6", width: 664 },
] as const;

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
