import { ApiError, errorText } from "../../api/errors";
import { showError } from "../ToastProvider";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import { PulseRing } from "./PulseRing";
import { shiftMonth, monthName, type Month } from "./model";
import { formatCents } from "../../utils/money";
export function ComparePanel({
  data,
  onClose
}: {
  data: Month;
  onClose: () => void;
}) {
  const [other, setOther] = useState(shiftMonth(data.month, -1));
  const query = useQuery({
    queryKey: ["trends", other],
    queryFn: async () => {
      const r = await apiClient.trends.$get({
        query: {
          month: other
        }
      });
      if (!r.ok) throw await ApiError.fromResponse(r);
      return (await r.json()) as Month;
    },
    retry: false
  });
  useEffect(() => { if (query.isError) showError(errorText(query.error)); }, [query.isError, query.error]);
  const diff = query.data ? data.spentCents - query.data.spentCents : 0;
  const names = [...new Set([...data.byCategory, ...(query.data?.byCategory ?? [])].map(c => c.category))];
  const biggestChange = names.map(category => ({
    category,
    delta: (data.byCategory.find(c => c.category === category)?.totalCents ?? 0) - (query.data?.byCategory.find(c => c.category === category)?.totalCents ?? 0)
  })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  return <section className="ns-card ns-compare" aria-label="Compare months"><div className="ns-row"><h2>Two months, alongside.</h2><button onClick={onClose}>Close comparison</button></div><label>Compare with <input type="month" value={other} onChange={e => {
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setOther(e.target.value);
      }} /></label>{query.isPending ? <p>Loading comparison…</p> : query.isError ? <div role="alert"><p>{errorText(query.error)}</p><button onClick={() => query.refetch()}>Retry comparison</button></div> : <><div className="ns-compare-pair">{[data, query.data].map((m, i) => <div key={i}><h3>{monthName(m.month)} {m.month.slice(0, 4)}</h3><strong>{formatCents(m.spentCents)}</strong><PulseRing month={m.month} spent={m.spentCents} budget={Math.max(1, data.spentCents, query.data.spentCents)} basis="of larger month" /><p>{m.hasData ? "Recorded outflows" : "No recorded outflows"}</p></div>)}</div><p className="ns-change">{monthName(data.month)} has {formatCents(Math.abs(diff))} {diff >= 0 ? "more" : "less"} recorded spending than {monthName(other)}. Rings show each total relative to the larger month, not a budget. Current months are partial; this compares recorded totals, not matched days.</p>{biggestChange && biggestChange.delta !== 0 && <p>{biggestChange.category} changed most: {formatCents(Math.abs(biggestChange.delta))} {biggestChange.delta > 0 ? "more" : "less"} recorded spending.</p>}<table><caption>What changed by category</caption><thead><tr><th>Category</th><th>{monthName(data.month)}</th><th>{monthName(other)}</th></tr></thead><tbody>{names.map(n => <tr key={n}><th>{n}</th><td>{formatCents(data.byCategory.find(c => c.category === n)?.totalCents ?? 0)}</td><td>{formatCents(query.data.byCategory.find(c => c.category === n)?.totalCents ?? 0)}</td></tr>)}</tbody></table></>}</section>;
}
