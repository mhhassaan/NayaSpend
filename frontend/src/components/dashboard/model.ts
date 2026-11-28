import type { Budget, Transaction } from "../../types/transaction";
export type Category = {
  category: string;
  totalCents: number;
};
export type Month = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: Category[];
  hasData: boolean;
  biggestPurchase?: {
    vendorRaw: string;
    amountCents: number;
  } | null;
};
export type DetailTab = "Everyday" | "Categories" | "Days" | "Bills";
export type Day = {
  date: string;
  spentCents: number;
  receivedCents: number;
  count: number;
};
export const currentMonth = () => new Date().toISOString().slice(0, 7);
export const shiftMonth = (month: string, delta: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + delta, 1)).toISOString().slice(0, 7);
export const monthName = (month: string, short = false) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en", {
  month: short ? "short" : "long",
  timeZone: "UTC"
});
export const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
export const elapsed = (month: string) => month > currentMonth() ? 0 : month === currentMonth() ? new Date().getUTCDate() : daysIn(month);
export const monthlyBudgets = (budgets: Budget[]) => budgets.filter(b => b.periodType === "monthly");
export function budgetState(spent: number, limit: number) {
  return spent > limit ? "Over budget" : spent >= limit * .8 ? "Close to limit" : "Within budget";
}
export const eligible = (t: Transaction) => t.reviewStatus === "committed" && !t.deletedAt && t.dedupResolution !== "discarded" && t.dedupResolution !== "pending";
export const colors = ["#381d2a", "#c4b8ff", "#ff5018", "#ffc6d4", "#8c8085", "#d9d2d5"];
const art = import.meta.glob<string>("../../assets/dashboard/*-t.webp", {
  eager: true,
  import: "default"
});
export const artSrc = (name: string) => art[`../../assets/dashboard/${name}-t.webp`];
export const categoryArt = (category: string) => /food|coffee|dining/i.test(category) ? "food" : /grocer/i.test(category) ? "groceries" : /transport|fuel/i.test(category) ? "transport" : /util|bill/i.test(category) ? "utilities" : "nayapay-receipt";
