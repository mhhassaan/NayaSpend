import type { Interval, SubscriptionData, SubscriptionRow } from "../../api/subscriptions";
import { addDays, diff, karachiToday } from "./model";

// Break-ui worst case, dev only: open /subscriptions?data=worst (ignored in production builds).
// One crowded day (6 renewals + 2 trial ends), a second late renewal, a very long name, an unknown
// amount, a big yearly amount, rows with no card label and a second card. Dates are relative to
// `today`, so the crowded day is always three days from now.

export function worstCaseData(today: string = karachiToday()): SubscriptionData {
  let id = 9000;
  const hist = (amount: number, start: string, every: number, n: number) => Array.from({ length: n }, (_, i) => ({ date: addDays(start, i * every), amountCents: amount }));
  const sub = (o: Partial<SubscriptionRow> & { displayName: string }): SubscriptionRow => {
    const daysUntilDue = o.nextDueDate ? diff(today, o.nextDueDate) : null;
    const status = o.status ?? "active";
    return {
      id: id++, kind: "subscription", status, amountCents: null, interval: null, nextDueDate: null, firstSeenOn: addDays(today, -200), lastChargedOn: null,
      trialEndsOn: null, source: "known_vendor", convertedFromTrial: 0, cardLabel: "NayaPay Visa ••4821", authorizedOn: null, chargeHistory: [], ...o,
      daysUntilDue, overdue: status === "active" && daysUntilDue != null && daysUntilDue < 0,
      daysSinceAuthorized: o.authorizedOn ? diff(o.authorizedOn, today) : 0, daysLeft: o.trialEndsOn ? diff(today, o.trialEndsOn) : null,
    };
  };
  const at = (n: number) => addDays(today, n);
  const crowd = at(3), monthly: Interval = "monthly";

  const subscriptions = [
    sub({ displayName: "Netflix", amountCents: 110000, interval: monthly, nextDueDate: at(2), lastChargedOn: at(-28), chargeHistory: hist(110000, at(-148), 30, 6) }),
    sub({ displayName: "Spotify Premium Family", amountCents: 89900, interval: monthly, nextDueDate: at(6), lastChargedOn: at(-24), chargeHistory: [...hist(64900, at(-208), 30, 3), ...hist(89900, at(-118), 30, 4)] }),
    sub({ displayName: "iCloud+ 200 GB", amountCents: 45000, interval: monthly, nextDueDate: at(13), lastChargedOn: at(-17), cardLabel: null, chargeHistory: hist(45000, at(-170), 30, 6) }),
    sub({ displayName: "Shapes Fitness — Clifton Block 4 (Platinum Annual Membership)", amountCents: 7200000, interval: "yearly", nextDueDate: at(78), lastChargedOn: at(-287), cardLabel: "HBL Debit ••0932", chargeHistory: [{ date: at(-652), amountCents: 6400000 }, { date: at(-287), amountCents: 7200000 }] }),
    sub({ displayName: "Jazz Super Card", amountCents: 120000, interval: monthly, nextDueDate: at(-3), lastChargedOn: at(-33), chargeHistory: hist(120000, at(-153), 30, 6) }),
    sub({ displayName: "Nayatel Fiber 50 Mbps", amountCents: 499900, interval: monthly, nextDueDate: crowd, lastChargedOn: at(-27), chargeHistory: hist(499900, at(-147), 30, 6) }),
    sub({ displayName: "Careem Plus", amountCents: 12900, interval: "weekly", nextDueDate: at(4), lastChargedOn: at(-3), cardLabel: null, chargeHistory: hist(12900, at(-59), 7, 8) }),
    sub({ displayName: "ChatGPT Plus", amountCents: null, interval: monthly, nextDueDate: at(11), lastChargedOn: at(-19), source: "authorization" }),
    sub({ displayName: "Microsoft 365 Family (6 users, 1 TB each) — annual plan billed monthly", amountCents: 2499900, interval: monthly, nextDueDate: crowd, lastChargedOn: at(-27), chargeHistory: hist(2499900, at(-147), 30, 6) }),
    sub({ displayName: "Adobe Creative Cloud All Apps", amountCents: 12500000, interval: "yearly", nextDueDate: crowd, lastChargedOn: at(-362), cardLabel: "HBL Debit ••0932", chargeHistory: [{ date: at(-727), amountCents: 9800000 }, { date: at(-362), amountCents: 12500000 }] }),
    sub({ displayName: "Patari Pro", amountCents: null, interval: monthly, nextDueDate: crowd, lastChargedOn: at(-27) }),
    sub({ displayName: "Tamasha", amountCents: 29900, interval: monthly, nextDueDate: crowd, lastChargedOn: at(-27), chargeHistory: hist(29900, at(-117), 30, 4) }),
    sub({ displayName: "Foodpanda Pro", amountCents: 19900, interval: "weekly", nextDueDate: crowd, lastChargedOn: at(-4), chargeHistory: hist(19900, at(-46), 7, 7) }),
    sub({ displayName: "Zong 4G Monthly Super Max Offer", amountCents: 150000, interval: monthly, nextDueDate: at(-7), lastChargedOn: at(-37), chargeHistory: hist(150000, at(-127), 30, 4) }),
  ];
  const trials = [
    sub({ kind: "trial", status: "watching", displayName: "Disney+ Hotstar", trialEndsOn: at(1), authorizedOn: at(-6), source: "authorization", amountCents: 69900, interval: monthly }),
    sub({ kind: "trial", status: "watching", displayName: "Canva Pro", trialEndsOn: at(14), authorizedOn: at(-16), source: "authorization", amountCents: 199900, interval: monthly }),
    sub({ kind: "trial", status: "watching", displayName: "Duolingo Super", trialEndsOn: null, authorizedOn: at(-2), source: "authorization", cardLabel: null }),
    sub({ kind: "trial", status: "watching", displayName: "Coursera Plus", trialEndsOn: crowd, authorizedOn: at(-4), source: "authorization", amountCents: 1250000, interval: monthly }),
    sub({ kind: "trial", status: "watching", displayName: "LinkedIn Premium Career", trialEndsOn: crowd, authorizedOn: at(-27), source: "authorization", amountCents: 849900, interval: monthly }),
  ];
  const ended = [
    sub({ status: "ended", displayName: "Amazon Prime Video", amountCents: 69900, interval: monthly, lastChargedOn: at(-148), chargeHistory: hist(69900, at(-298), 30, 5) }),
    sub({ status: "dismissed", displayName: "Daraz.pk", amountCents: 349900, interval: monthly, lastChargedOn: at(-3) }),
  ];
  const active = subscriptions.filter((s) => s.status === "active");
  const soon = active.filter((s) => s.daysUntilDue != null && s.daysUntilDue >= 0 && s.daysUntilDue <= 7);
  const next = [...active].filter((s) => s.daysUntilDue != null && s.daysUntilDue >= 0).sort((a, b) => (a.daysUntilDue as number) - (b.daysUntilDue as number))[0];
  return {
    connected: true,
    summary: {
      activeCount: active.length, trialCount: trials.length, trialsEndingSoonCount: trials.filter((t) => t.daysLeft != null && t.daysLeft <= 3).length, monthlyEquivalentCents: 0,
      nextDue: next ? { name: next.displayName, date: next.nextDueDate as string, amountCents: next.amountCents } : null, dueNext7DaysCents: soon.reduce((n, s) => n + (s.amountCents || 0), 0),
    },
    subscriptions, trials, ended,
  };
}
