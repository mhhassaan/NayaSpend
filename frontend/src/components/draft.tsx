import { useEffect, useRef, useState, type ReactNode } from "react";
import { artSrc } from "./dashboard/model";

// Building blocks for the redesigned pages. Markup and class names follow the
// agreed round-9 drafts; the styles live in styles/draft-pages.css under `.dp`.

export function Art({ name, className }: { name: string; className?: string }) {
  const src = artSrc(name);
  return src ? <img className={className} src={src} alt="" draggable={false} /> : null;
}

/** The drafts' side drawer: a native <dialog> (focus trap, Escape, inert page) that
 *  slides in from the right on wide screens and rises as a sheet on phones. The CSS
 *  handles the transition; this keeps the content mounted until it has left. */
export function DraftDrawer({ open, label, onClose, children, className }: { open: boolean; label: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [kept, setKept] = useState<ReactNode>(null);
  const keptFromOpen = open ? children : null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    } else if (!open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      setKept(children);
      return;
    }
    // Let the closing transition play before the content goes away.
    const timer = window.setTimeout(() => setKept(null), 320);
    return () => window.clearTimeout(timer);
  }, [open, children]);

  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onClose={() => { if (open) onClose(); }}
      onClick={(event) => { if (event.target === ref.current) onClose(); }}
    >
      {keptFromOpen ?? kept}
    </dialog>
  );
}

/** The drafts' Choose / Check / Done progress line for the two Add pages. */
export function Stepper({ active, label = "Progress" }: { active: number; label?: string }) {
  return (
    <div className="stepper" aria-label={label}>
      {["Choose", "Check", "Done"].map((step, i) => (
        <span key={step} className={i === active ? "active" : ""} aria-current={i === active ? "step" : undefined}>
          <b>{i + 1}</b>
          {step}
        </span>
      ))}
    </div>
  );
}

export function EmptyBlock({ title, copy, art, children }: { title: string; copy: string; art: string; children?: ReactNode }) {
  return (
    <section className="empty-state">
      <div>
        <h2>{title}</h2>
        <p>{copy}</p>
        {children}
      </div>
      <Art name={art} />
    </section>
  );
}

export function ErrorBlock({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <section className="error-state" role="alert">
      <h2>{title}</h2>
      <p>{message}</p>
      <button type="button" className="primary" onClick={onRetry}>Retry</button>
    </section>
  );
}

export function BusyBlock({ title, copy, testId }: { title: string; copy: string; testId?: string }) {
  return (
    <section className="busy" role="status" data-testid={testId}>
      <h2>{title}</h2>
      <p>{copy}</p>
    </section>
  );
}
