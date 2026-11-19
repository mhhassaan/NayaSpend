import { errorText } from "../api/errors";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, showError, showSuccess } from "../components";
import { subscriptionsApi, type SubscriptionInput, type SubscriptionRow, type Interval } from "../api/subscriptions";
import { formatCents, parseRupeesToCents } from "../utils/money";

const action = "min-h-11 rounded-md border border-mid-grey px-3 py-2 text-[13px] font-medium motion-safe:transition-transform motion-safe:active:scale-[0.97] [@media(hover:hover)]:hover:bg-silver-frost disabled:opacity-50";
const field = "min-h-11 w-full rounded-md border border-mid-grey bg-bg-surface p-2 text-[15px]";
const dateLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function EditForm({ row, onSave, pending }: { row?: SubscriptionRow; onSave: (input: SubscriptionInput) => void; pending: boolean }) {
  const [name, setName] = useState(row?.displayName ?? "");
  const [amount, setAmount] = useState(row?.amountCents ? String(row.amountCents / 100) : "");
  const [interval, setInterval] = useState<Interval | "">(row?.interval ?? "");
  const [date, setDate] = useState(row?.nextDueDate ?? "");
  const [trialEnd, setTrialEnd] = useState(row?.trialEndsOn ?? "");
  const [error, setError] = useState("");
  return <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault();
    const cents = amount ? parseRupeesToCents(amount) : null;
    if (!name.trim() || (amount && (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(cents) || cents! <= 0))) {
      setError("Enter a name and a valid positive amount in rupees."); return;
    }
    setError("");
    onSave({ name: name.trim(), amountCents: cents, interval: interval || null, nextDueDate: date || null,
      ...(row?.kind === "trial" ? { trialEndsOn: trialEnd || null } : {}) });
  }}>
    <label className="text-[13px]">Name<input required maxLength={200} className={field} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="text-[13px]">Amount (Rs.)<input inputMode="decimal" className={field} value={amount} onChange={e => setAmount(e.target.value)} /></label>
    <label className="text-[13px]">Interval<select className={field} value={interval} onChange={e => setInterval(e.target.value as Interval | "")}>
      <option value="">Not set</option>{["weekly", "monthly", "quarterly", "yearly"].map(v => <option key={v} value={v}>{v}</option>)}
    </select></label>
    <label className="text-[13px]">Next payment date<input type="date" className={field} value={date} onChange={e => setDate(e.target.value)} /></label>
    {row?.kind === "trial" && <label className="text-[13px]">Trial end date<input type="date" className={field} value={trialEnd} onChange={e => setTrialEnd(e.target.value)} /></label>}
    {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
    <button className={action} disabled={pending} type="submit">Save</button>
  </form>;
}

function CycleProgress({ row }: { row: SubscriptionRow }) {
  const start = row.kind === "trial" ? row.authorizedOn ?? row.firstSeenOn : row.lastChargedOn;
  const end = row.kind === "trial" ? row.trialEndsOn : row.nextDueDate;
  if (!start || !end) return null;
  const total = Date.parse(end) - Date.parse(start);
  if (total <= 0) return null;
  const remaining = (row.kind === "trial" ? row.daysLeft : row.daysUntilDue) ?? 0;
  const progress = Math.max(0, Math.min(100, (1 - remaining * 86_400_000 / total) * 100));
  return <div role="progressbar" aria-label={`${row.displayName} cycle elapsed`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} className="mt-3 h-1 overflow-hidden rounded-full bg-mid-grey">
    <div className={row.overdue ? "h-full bg-orange-500" : "h-full bg-accent"} style={{ width: `${progress}%` }} />
  </div>;
}

function SubscriptionEntry({ row }: { row: SubscriptionRow }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({ mutationFn: (body: SubscriptionInput) => subscriptionsApi.update(row.id, body),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["subscriptions"] }); showSuccess("Updated"); },
    onError: (err) => showError(errorText(err)) });
  const trial = row.kind === "trial";
  const due = row.daysUntilDue;
  return <Card className="min-w-0">
    <details>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-md motion-safe:transition-transform motion-safe:active:scale-[0.97] [@media(hover:hover)]:hover:bg-silver-frost">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-purple text-accent">{row.displayName.slice(0, 1).toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold">{row.displayName}</span>
          <span className={`block text-[13px] ${row.overdue ? "text-orange-700" : "text-text-secondary"}`}>
            {trial ? `Authorized ${row.daysSinceAuthorized} days ago${row.cardLabel ? ` on ${row.cardLabel}` : ""}`
              : row.nextDueDate ? `${row.overdue ? `${Math.abs(due!)} days overdue` : due === 0 ? "Due today" : `Due in ${due} days`} · ${dateLabel(row.nextDueDate)}` : "Next payment date not set"}
          </span>
        </span>
        {!trial && <span className="max-w-[40%] break-words text-right text-[13px]">{row.amountCents === null ? "Amount not set" : formatCents(row.amountCents)}<span className="block text-text-secondary">{row.interval ?? "Interval not set"}</span></span>}
      </summary>
      <div className="mt-3 border-t border-mid-grey pt-3">
        <p className="text-[13px] text-text-secondary">{row.convertedFromTrial ? "Converted from a card authorization. " : ""}Changes you save are protected from automatic detection.</p>
        {!!row.chargeHistory.length && <div className="mt-3"><h3 className="text-[13px] font-semibold">Recent charges</h3><ul>{row.chargeHistory.map((c, i) => <li className="flex justify-between gap-3 py-2 text-[13px]" key={`${c.date}-${i}`}><span>{dateLabel(c.date)}</span><span>{formatCents(c.amountCents)}</span></li>)}</ul></div>}
        <EditForm row={row} onSave={body => mutation.mutate(body)} pending={mutation.isPending} />
        {!trial && <button className={`${action} mt-3`} disabled={mutation.isPending} onClick={() => mutation.mutate({ status: "dismissed" })}>Not a subscription</button>}
      </div>
    </details>
    {mutation.isError && <p role="alert" className="mt-2 text-sm text-danger">{errorText(mutation.error)}</p>}
    <CycleProgress row={row} />
    {trial && <div className="mt-3 flex flex-wrap items-center gap-2">
      {row.daysLeft !== null && <p className="w-full text-[13px]">{row.daysLeft < 0 ? `Trial ended ${-row.daysLeft} days ago` : row.daysLeft === 0 ? "Trial ends today" : `Ends in ${row.daysLeft} days`}</p>}
      <span className="text-[13px] text-text-secondary">Trial length</span>
      {[7, 14, 30].map(days => <button key={days} className={action} disabled={mutation.isPending} onClick={() => mutation.mutate({ trialDays: days })}>{days} days</button>)}
      <button className={action} disabled={mutation.isPending} onClick={() => mutation.mutate({ kind: "subscription", status: "active" })}>Convert to subscription</button>
      <button className={action} disabled={mutation.isPending} onClick={() => mutation.mutate({ status: "dismissed" })}>Not a trial</button>
    </div>}
  </Card>;
}

export function Subscriptions() {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [scanProgress, setScanProgress] = useState("");
  const [resumeToken, setResumeToken] = useState<string | undefined>();
  const query = useQuery({ queryKey: ["subscriptions"], queryFn: subscriptionsApi.list });
  useEffect(() => { if (query.isError) showError(errorText(query.error)); }, [query.isError, query.error]);
  const add = useMutation({ mutationFn: subscriptionsApi.create, onSuccess: () => {
    setCreating(false); queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
  }, onError: (err) => showError(errorText(err)) });
  const scan = useMutation({ mutationFn: async () => {
    let pageToken = resumeToken, fetched = 0;
    do {
      setScanProgress(`Scanning history · ${fetched} emails checked`);
      const result = await subscriptionsApi.rescan(pageToken);
      fetched += result.fetched;
      pageToken = result.nextPageToken ?? undefined;
      setResumeToken(pageToken);
    } while (pageToken);
    await subscriptionsApi.refresh();
    setScanProgress(`Scan complete · ${fetched} emails checked`);
  }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["subscriptions"] }),
  onError: (err) => { setScanProgress(errorText(err, "Retry the scan to resume from the last saved page.")); showError(errorText(err)); } });
  if (query.isPending) return <div data-testid="subscriptions-skeleton" className="flex flex-col gap-3" aria-label="Loading subscriptions">{[1, 2, 3].map(i => <div key={i} className="h-20 rounded-xl bg-mid-grey motion-safe:animate-pulse" />)}</div>;
  if (query.isError) return <div className="flex flex-col items-center gap-4 p-8"><p>{errorText(query.error)}</p><button className={action} onClick={() => query.refetch()}>Retry</button></div>;
  const data = query.data, summary = data.summary;
  const empty = !data.subscriptions.length && !data.trials.length;
  return <div className="mx-auto flex max-w-3xl flex-col gap-5 font-body">
    <header><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-[20px] font-semibold">Subscriptions</h1><button className={action} onClick={() => setCreating(v => !v)}>{creating ? "Cancel" : "Add subscription"}</button></div>
      <p className="mt-2 text-[15px] text-text-secondary">You pay about {formatCents(summary.monthlyEquivalentCents)} a month across {summary.activeCount} {summary.activeCount === 1 ? "subscription" : "subscriptions"}.</p>
    </header>
    <dl className="grid grid-cols-3 gap-3 text-[13px]">
      <div><dt className="text-text-secondary">Monthly total</dt><dd className="mt-1 break-words font-semibold">{formatCents(summary.monthlyEquivalentCents)}</dd></div>
      <div><dt className="text-text-secondary">Next payment</dt><dd className="mt-1 font-semibold">{summary.nextDue ? dateLabel(summary.nextDue.date) : "None scheduled"}</dd>{summary.nextDue && <dd className="break-words text-[12px] text-text-secondary">{summary.nextDue.name}{summary.nextDue.amountCents !== null ? ` · ${formatCents(summary.nextDue.amountCents)}` : ""}</dd>}</div>
      <div><dt className="text-text-secondary">Free trials</dt><dd className="mt-1 font-semibold">{summary.trialCount}</dd>{summary.trialsEndingSoonCount > 0 && <dd className="text-[12px] text-text-secondary">{summary.trialsEndingSoonCount} ending soon</dd>}</div>
    </dl>
    {data.subscriptions.some(row => row.amountCents === null || row.interval === null) && <p className="text-[12px] text-text-secondary">Set missing amounts or intervals to include them in your monthly total.</p>}
    {add.isError && <p role="alert" className="text-sm text-danger">{errorText(add.error)}</p>}
    {creating && <Card><EditForm onSave={body => add.mutate(body)} pending={add.isPending} /></Card>}
    {empty && <Card><p className="text-[15px]">{!data.connected ? "Connect Gmail to detect subscriptions and card authorizations." : data.ended.length ? "All clear. No active subscriptions or trials." : "Nothing detected yet. Scan your history to find card authorizations."}</p>
      {!data.connected && <Link className={`${action} mt-3 inline-flex items-center`} to="/capture-health">Connect Gmail</Link>}
    </Card>}
    <section className="flex flex-col gap-3" aria-labelledby="subscription-list"><h2 id="subscription-list" className="text-[18px] font-semibold">Subscriptions</h2>
      {data.subscriptions.length ? data.subscriptions.map(row => <SubscriptionEntry key={row.id} row={row} />) : <p className="text-[13px] text-text-secondary">No active subscriptions.</p>}
    </section>
    <section className="flex flex-col gap-3" aria-labelledby="trial-list"><h2 id="trial-list" className="text-[18px] font-semibold">Free trials &amp; card on file</h2>
      <p className="text-[13px] text-text-secondary">NayaPay tells us when you save your card, but doesn't tell us whether it's a free trial or how long it lasts. Set a trial length from the authorization date, or an end date in the details.</p>
      {data.trials.length ? data.trials.map(row => <SubscriptionEntry key={row.id} row={row} />) : <p className="text-[13px] text-text-secondary">No trials to watch.</p>}
    </section>
    {data.connected && <div><button className={action} disabled={scan.isPending} onClick={() => scan.mutate()}>{scan.isPending ? "Scanning…" : resumeToken ? "Resume scan" : "Scan my history"}</button><p role="status" className="mt-2 text-[12px] text-text-secondary">{scanProgress}</p></div>}
    {!!data.ended.length && <details><summary className="min-h-11 cursor-pointer py-3 text-[13px] text-text-secondary">Ended &amp; dismissed ({data.ended.length})</summary>{data.ended.map(row => <p className="py-2 text-[13px]" key={row.id}>{row.displayName} · {row.status}</p>)}</details>}
  </div>;
}
