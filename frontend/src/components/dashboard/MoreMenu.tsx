import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";

// The header's overflow menu: the secondary actions that used to sit in a row of their own.
export function MoreMenu({ onCompare, onShare, canShare }: { onCompare: () => void; onShare: () => void; canShare: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); trigger.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  }
  const close = () => setOpen(false);

  return (
    <div className="nd-more" ref={box} onKeyDown={onKeyDown}>
      <button ref={trigger} type="button" className="nd-btn is-icon" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      <div className="nd-menu" role="menu" aria-label="More actions" data-open={open} hidden={!open}>
        <Link role="menuitem" to="/statement-upload" onClick={close}>Upload statement</Link>
        <button role="menuitem" type="button" onClick={() => { close(); onCompare(); }}>Compare months</button>
        {canShare && <button role="menuitem" type="button" onClick={() => { close(); onShare(); }}>Share your month</button>}
        <hr />
        <Link role="menuitem" to="/budgets" onClick={close}>Budgets</Link>
        <Link role="menuitem" to="/bills" onClick={close}>Bills</Link>
      </div>
    </div>
  );
}
