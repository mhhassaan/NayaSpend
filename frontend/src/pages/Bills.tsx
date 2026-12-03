import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorText } from "../api/errors";
import { showError, showSuccess } from "../components";
import { fetchBills, fetchTransactions } from "../components/nav/queries";
import { Greeting } from "../components/dashboard/Greeting";
import { useSessionUser } from "../lib/session";
import { billsGreeting, billsWaiting } from "../components/bills/greeting";
import { BillSheet, type SheetMode } from "../components/bills/BillSheet";
import { CalendarCard } from "../components/bills/CalendarCard";
import { ListCard, type ListView } from "../components/bills/ListCard";
import { LooksPaidCard } from "../components/bills/LooksPaidCard";
import { BillsSkeleton } from "../components/bills/Skeleton";
import { FirstRun, LoadError } from "../components/bills/States";
import { Tiles } from "../components/bills/Tiles";
import { PlusIcon } from "../components/bills/parts";
import {
  MAX_AHEAD, addDays, buildHistory, long, monthItems, monthName, nextAfterPay, parts, shiftMonth, short, suggest, sum, todayIso, windowItems,
  type Ctx, type Marks, type Suggestion,
} from "../components/bills/model";
import { useBillActions, type BillInput } from "../components/bills/useBillActions";
import type { Bill } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/bills/bills.css";
import { PageHint } from "../components/onboarding/PageHint";

// The Bills page, built from draft L4 "Calm calendar": two totals on top, a small dates-only calendar beside a list that
// starts as "the next 14 days", and one sheet for a bill's details, changes and delete (?bill=<id> or ?bill=new in the
// URL, so Esc and the browser's Back both close it).

const WINDOW = 14;
const reduced = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
type Start = { start: SheetMode; vendor?: string; date?: string; hint?: "pay" };

export function Bills() {
  const user = useSessionUser();
  const [hour] = useState(() => new Date().getHours());
  const [today] = useState(todayIso);
  const nowP = parts(today);
  const [cursor, setCursor] = useState({ y: nowP.y, m: nowP.m });
  const [sel, setSel] = useState<string | null>(null);
  const [hov, setHov] = useState<string | null>(null);
  const [marks, setMarks] = useState<Marks>({});
  const [paying, setPaying] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const actions = useBillActions();

  const billsQuery = useQuery({ queryKey: ["bills"], queryFn: fetchBills });
  const txQuery = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });
  useEffect(() => { if (billsQuery.isError) showError(errorText(billsQuery.error)); }, [billsQuery.isError, billsQuery.error]);

  const bills = useMemo(() => [...(billsQuery.data ?? [])].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || a.id - b.id), [billsQuery.data]);
  const history = useMemo(() => buildHistory(bills, txQuery.data), [bills, txQuery.data]);
  const ctx: Ctx = useMemo(() => ({ today, marks, history, ready: !txQuery.isPending }), [today, marks, history, txQuery.isPending]);

  /* ---------- the sheet: ?bill=<id> | new ---------- */
  const raw = params.get("bill");
  const billId = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  const isNew = raw === "new";
  const activeBill = billId != null ? bills.find((b) => b.id === billId) ?? null : null;
  const wanted = isNew || activeBill != null;
  const [mounted, setMounted] = useState(false);
  const [skey, setSkey] = useState(0);
  const last = useRef<Bill | null>(null);
  if (activeBill) last.current = activeBill;
  const startRef = useRef<Start>({ start: "detail" });
  const pushed = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (wanted) setMounted(true); }, [wanted]);
  useEffect(() => { if (raw == null) pushed.current = false; }, [raw]);
  // A ?bill that matches nothing is dropped once the bills are known.
  useEffect(() => {
    if (billsQuery.data && raw != null && !wanted && !mounted) setParams((p) => { const n = new URLSearchParams(p); n.delete("bill"); return n; }, { replace: true });
  }, [billsQuery.data, raw, wanted, mounted, setParams]);
  useEffect(() => {
    pageRef.current?.toggleAttribute("inert", mounted);
    document.documentElement.classList.toggle("bl-sheet-open", mounted);
    return () => document.documentElement.classList.remove("bl-sheet-open");
  }, [mounted]);

  const openWith = (value: string, s: Start, el?: HTMLElement | null) => {
    startRef.current = s;
    trigger.current = el ?? (document.activeElement as HTMLElement | null);
    setSkey((k) => k + 1);
    const replace = pushed.current;
    pushed.current = true;
    setParams((p) => { const n = new URLSearchParams(p); n.set("bill", value); return n; }, { replace });
  };
  const openBill = (b: Bill, el?: HTMLElement | null, s: Start = { start: "detail" }) => openWith(String(b.id), s, el);
  const openNew = (vendor?: string, date?: string, el?: HTMLElement | null) => openWith("new", { start: "add", vendor, date }, el);
  const closeSheet = useCallback(() => {
    if (pushed.current) { pushed.current = false; navigate(-1); }
    else setParams((p) => { const n = new URLSearchParams(p); n.delete("bill"); return n; }, { replace: true });
  }, [navigate, setParams]);
  const exited = useCallback(() => {
    setMounted(false);
    const t = trigger.current, id = last.current?.id;
    requestAnimationFrame(() => {
      const el = t && t.isConnected ? t : document.querySelector<HTMLElement>(`[data-bill-id="${id}"]`) ?? document.querySelector<HTMLElement>("[data-add-bill]");
      el?.focus({ preventScroll: true });
    });
  }, []);

  /* ---------- changes ---------- */
  const undoPay = async (b: Bill, from: string) => {
    try {
      await actions.change(b.id, { nextDueDate: from });
      setMarks((m) => { const n = { ...m }; delete n[b.id]; return n; });
    } catch (err) { showError(errorText(err)); }
  };
  // Mark as paid moves the saved date to the next one (a PATCH), with an Undo. A date we can't work out is asked for.
  const pay = (b: Bill) => {
    if (paying != null) return;
    const next = nextAfterPay(b, today);
    if (!next) { openBill(b, null, { start: "edit", hint: "pay" }); return; }
    const from = b.nextDueDate;
    const go = async () => {
      try {
        await actions.change(b.id, { nextDueDate: next }, () => setMarks((m) => ({ ...m, [b.id]: { for: from, on: today } })));
        toast(`${b.vendor} paid · next due ${short(next)}`, { duration: 8000, action: { label: "Undo", onClick: () => { void undoPay(b, from); } } });
      } catch (err) { showError(errorText(err)); }
      finally { setPaying(null); }
    };
    setPaying(b.id);
    if (reduced()) void go(); else setTimeout(() => { void go(); }, 420);
  };
  const save = async (bill: Bill | null, patch: Partial<BillInput>) => {
    if (bill) {
      if (!Object.keys(patch).length) return;
      await actions.change(bill.id, patch);
      showSuccess(`Saved ${patch.vendor ?? bill.vendor}`);
      return;
    }
    const made = await actions.create(patch as BillInput);
    showSuccess(`Added ${made.vendor} · next due ${short(made.nextDueDate)}`);
    closeSheet();
  };
  const remove = async (bill: Bill) => {
    await actions.remove(bill.id);
    showSuccess(`Deleted ${bill.vendor}`);
    closeSheet();
  };
  const suggestions = useMemo(() => suggest(txQuery.data, bills, today), [txQuery.data, bills, today]);
  const addSuggested = async (s: Suggestion) => {
    setAdding(true);
    try {
      const made = await actions.create({ vendor: s.vendor, expectedAmount: s.amount, expectedInterval: "monthly", nextDueDate: s.nextDueDate });
      showSuccess(`Added ${made.vendor} · next due ${short(made.nextDueDate)}`);
    } catch (err) { showError(errorText(err)); }
    finally { setAdding(false); }
  };

  /* ---------- the month on screen ---------- */
  const { y, m } = cursor;
  const isCur = y === nowP.y && m === nowP.m;
  const aheadNow = (y * 12 + m) - (nowP.y * 12 + nowP.m);
  const items = useMemo(() => monthItems(bills, y, m, ctx), [bills, y, m, ctx]);
  const curItems = useMemo(() => (isCur ? items : monthItems(bills, nowP.y, nowP.m, ctx)), [isCur, items, bills, nowP.y, nowP.m, ctx]);
  const win = useMemo(() => windowItems(bills, WINDOW, ctx), [bills, ctx]);
  const winEnd = addDays(today, WINDOW - 1);
  const s = sum(items);
  const winTotal = win.reduce((n, i) => n + i.bill.expectedAmount, 0);
  const mon = monthName(m);

  const viewFor = (d: string | null): ListView => (d ? { kind: "day", date: d, items: items.filter((i) => i.date === d) } : isCur ? { kind: "win", items: win } : { kind: "month", items });
  const view = viewFor(hov ?? sel);
  const settled = viewFor(sel);
  const nextBeyond = bills.map((b) => b.nextDueDate).filter((d) => d > winEnd).sort()[0] ?? null;
  const hits = [...new Map([...win, ...curItems].filter((i) => i.kind !== "paid" && !i.projected).map((i) => [i.bill.id, i])).values()];

  const goMonth = (delta: number) => {
    const t = shiftMonth(y, m, delta), ahead = (t.y * 12 + t.m) - (nowP.y * 12 + nowP.m);
    if (ahead < 0 || ahead > MAX_AHEAD) return;
    setCursor(t); setSel(null); setHov(null);
  };
  const pick = (date: string) => { setSel((cur) => (cur === date ? null : date)); setHov(null); };

  /* ---------- the page ---------- */
  const greeting = billsQuery.data ? billsGreeting(hour, user?.displayName, bills, ctx) : billsWaiting(hour, user?.displayName, billsQuery.isError);
  const gkey = billsQuery.data ? `${bills.length}|${greeting.fx}|${greeting.post}` : billsQuery.isError ? "err" : "load";
  const head = (add: boolean) => (
    <header className="nd-head">
      <div className="nd-head-l"><Greeting key={gkey} g={greeting} /></div>
      {add && (
        <div className="nd-acts">
          <button type="button" className="nd-btn is-primary" data-add-bill onClick={(e) => openNew(undefined, sel ?? undefined, e.currentTarget)}><PlusIcon /> Add a bill</button>
        </div>
      )}
    </header>
  );

  let body: React.ReactNode;
  if (billsQuery.isPending) {
    return <div className="nd bl">{head(false)}<BillsSkeleton /></div>;
  } else if (billsQuery.isError) {
    body = <>{head(false)}<LoadError message={errorText(billsQuery.error)} onRetry={() => void billsQuery.refetch()} /></>;
  } else if (!bills.length) {
    body = (
      <>
        {head(true)}
        <FirstRun suggestions={suggestions} busy={adding} onQuick={(v) => openNew(v)} onAdd={() => openNew()} onSuggest={(x) => void addSuggested(x)} />
      </>
    );
  } else {
    body = (
      <>
        {head(true)}
        <PageHint page="bills" />
        <Tiles month={mon} isCur={isCur} paid={s.paid} toPay={s.toPay} total={s.total} toPayN={s.toPayN} winTotal={winTotal} winN={win.length} from={today} to={winEnd} windowDays={WINDOW} />
        <p className="bl-sr" role="status">{settled.kind === "day" ? long(settled.date!) : settled.kind === "win" ? `Next ${WINDOW} days` : `All of ${mon}`}: {settled.items.length} {settled.items.length === 1 ? "bill" : "bills"}</p>
        <div className="bl-g">
          <div className="bl-l">
            <CalendarCard y={y} m={m} today={today} isCur={isCur} windowDays={WINDOW} items={items} sel={sel} canPrev={aheadNow > 0} canNext={aheadNow < MAX_AHEAD} onPick={pick} onHover={setHov} onMonth={goMonth} />
            <LooksPaidCard items={hits} ctx={ctx} onPay={pay} />
          </div>
          <ListCard view={view} ctx={ctx} monthLabel={mon} windowDays={WINDOW} isCur={isCur} pinned={sel != null} paying={paying} nextBeyond={nextBeyond} onUnpick={() => { setSel(null); setHov(null); }} onOpen={(b, el) => openBill(b, el)} onPay={pay} />
        </div>
      </>
    );
  }

  const shownBill = activeBill ?? last.current;
  return (
    <>
      <div className="nd bl" ref={pageRef}>{body}</div>
      {createPortal(
        <div className="nd bl-layer">
          {mounted && (isNew || shownBill) && (
            <BillSheet
              key={skey}
              bill={isNew ? null : shownBill}
              start={startRef.current.start}
              vendor={startRef.current.vendor}
              date={startRef.current.date}
              hint={startRef.current.hint}
              open={wanted}
              ctx={ctx}
              onClose={closeSheet}
              onExited={exited}
              onPay={pay}
              onSave={save}
              onDelete={remove}
            />
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
