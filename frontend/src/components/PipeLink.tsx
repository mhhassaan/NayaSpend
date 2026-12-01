export type PipeState = "ok" | "off" | "warn" | "bad";

const X = (
  <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);

/** A connector between two tiles: steady line when ok, dashed when not, a sheen while `run`, and a parted link with a mark when it breaks. */
export function PipeLink({ state, run = false, className = "" }: { state: PipeState; run?: boolean; className?: string }) {
  return (
    <i className={`cp-lk${className ? ` ${className}` : ""}`} data-s={state} data-run={run && state === "ok" ? "1" : "0"} aria-hidden="true">
      <b className="cp-ln">
        <b className="cp-h cp-h1"><b className="cp-sd" /><b className="cp-ds" /></b>
        <b className="cp-h cp-h2"><b className="cp-sd" /><b className="cp-ds" /></b>
        <b className="cp-sh" />
      </b>
      <b className="cp-mk">{X}</b>
    </i>
  );
}
