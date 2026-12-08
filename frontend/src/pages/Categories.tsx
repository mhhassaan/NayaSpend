import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, errorText } from "../api/errors";
import { apiClient } from "../api/client";
import { showSuccess } from "../components";
import { Greeting } from "../components/dashboard/Greeting";
import { MonthRuler } from "../components/dashboard/MonthRuler";
import { currentMonth, monthName } from "../components/dashboard/model";
import { fetchTransactions } from "../components/nav/queries";
import { buildPage, categoriesGreeting } from "../components/categories/model";
import { CategoryCard, EditCategoryDialog, EditRuleDialog, MonthCard, MoveDialog, NeedsHome, NewCategoryDialog } from "../components/categories/Parts";
import { CatIcon } from "../components/categories/icons";
import { useCategories, useCategoryActions, useCategoryRules } from "../components/categories/useCategories";
import { categoryList, live, monthOf, spendByMonth } from "../components/transactions/model";
import { useSessionUser } from "../lib/session";
import type { Budget, Category, CategoryRule } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/transactions/transactions.css";
import "../components/categories/categories.css";

// The Categories page (draft B): the month bar, "Needs a home" for payments with no category, and a card per category
// with its month total, share, last month, a meter and the "always" rules that feed it. A card's menu edits, merges or
// deletes one of your own categories.

type Dialog =
  | { kind: "new" }
  | { kind: "edit" | "merge" | "delete"; category: Category }
  | { kind: "rule"; rule: CategoryRule };

export function Categories() {
  const user = useSessionUser();
  const hour = new Date().getHours();
  const now = currentMonth();
  const [month, setMonth] = useState(now);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const actions = useCategoryActions();
  const freshTimer = useRef<number>();
  // The cards rise in once, when the page first fills; a later reorder must not replay it.
  const [entering, setEntering] = useState(true);

  const categories = useCategories();
  const rules = useCategoryRules();
  const transactions = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });
  const budgets = useQuery({
    queryKey: ["budgets"],
    queryFn: async () => {
      const res = await apiClient.budgets.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Budget[];
    },
  });

  const rows = useMemo(() => (transactions.data ?? []).filter(live), [transactions.data]);
  const list = categories.data;
  const page = useMemo(() => (list && transactions.data ? buildPage(list, rows, rules.data ?? [], month) : null), [list, transactions.data, rows, rules.data, month]);
  const names = useMemo(() => categoryList(rows), [rows, list]); // eslint-disable-line react-hooks/exhaustive-deps
  const spend = useMemo(() => spendByMonth(rows), [rows]);
  const first = useMemo(() => { const months = rows.map(monthOf).filter((m) => m <= now).sort(); return months[0] ?? now; }, [rows, now]);
  const ready = !!page;
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => setEntering(false), 900);
    return () => window.clearTimeout(id);
  }, [ready]);
  useEffect(() => () => window.clearTimeout(freshTimer.current), []);

  const failed = categories.isError || transactions.isError;
  const mn = monthName(month);
  const greeting = categoriesGreeting(hour, user?.displayName, { month, monthName: mn, page, failed });
  const countOf = (name: string) => rows.filter((t) => t.category === name).length;

  function highlight(name: string) {
    setFresh(name);
    window.clearTimeout(freshTimer.current);
    freshTimer.current = window.setTimeout(() => setFresh(null), 1800);
  }

  return (
    <div className="nd tx cg">
      <header className="nd-head">
        <div className="nd-head-l"><Greeting key={`${month}-${failed}-${page ? "ready" : "wait"}`} g={greeting} /></div>
        <div className="nd-acts">
          <button type="button" className="nd-btn is-primary" onClick={() => setDialog({ kind: "new" })}><CatIcon name="plus" size={18} /> New category</button>
        </div>
      </header>

      {failed ? (
        <section className="tx-card tx-fail" role="alert">
          <h2>We couldn’t load your categories.</h2>
          <p>{errorText(categories.error ?? transactions.error)}</p>
          <button type="button" className="tx-btn primary" onClick={() => { void categories.refetch(); void transactions.refetch(); }}>Try again</button>
        </section>
      ) : !page || !list ? (
        <div className="cg-skel" aria-busy="true" aria-label="Loading categories"><i /><i /><i /></div>
      ) : (
        <>
          <div className="tx-band"><MonthRuler month={month} first={first} now={now} spend={spend} onChange={setMonth} /></div>
          <div className="cg-top">
            <MonthCard page={page} rows={rows} month={month} monthName={mn} />
            <NeedsHome page={page} rows={rows} categories={names} month={month} />
          </div>
          <div className={`cg-grid${entering ? " is-entering" : ""}`}>
            {page.cards.map((card, i) => (
              <div key={card.category.name} className="cg-cell" style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
                <CategoryCard
                  card={card}
                  fresh={fresh === card.category.name}
                  monthName={mn}
                  onMenu={(kind, category) => setDialog({ kind, category })}
                  onEditRule={(rule) => setDialog({ kind: "rule", rule })}
                  onDropRule={(rule) => void actions.dropRule(rule)}
                />
              </div>
            ))}
            <button type="button" className="cg-card cg-ghost" onClick={() => setDialog({ kind: "new" })}>
              <CatIcon name="plus" size={24} />
              <span className="cg-ghost-t">A category of your own</span>
              <span className="cg-note">Rides, rent, the cat.</span>
            </button>
          </div>
        </>
      )}

      {dialog?.kind === "new" && list && (
        <NewCategoryDialog actions={actions} categories={list} onClose={() => setDialog(null)} onMade={(c) => { showSuccess(`${c.name} is ready. Sort a payment into it to fill it.`); highlight(c.name); }} />
      )}
      {dialog?.kind === "edit" && list && <EditCategoryDialog actions={actions} categories={list} category={dialog.category} onClose={() => setDialog(null)} />}
      {(dialog?.kind === "delete" || dialog?.kind === "merge") && list && (
        <MoveDialog mode={dialog.kind} actions={actions} categories={list} category={dialog.category} count={countOf(dialog.category.name)} budgets={budgets.data} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "rule" && list && <EditRuleDialog actions={actions} categories={list} rule={dialog.rule} onClose={() => setDialog(null)} />}
    </div>
  );
}
