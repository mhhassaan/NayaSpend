import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "./parts";

// A small modal on the native <dialog> (focus trap, Escape, inert page). Mounted means open; unmounting closes it
// and puts focus back where it was. Without showModal (old engines, jsdom) it falls back to a plain open dialog.
export function Modal({ label, onClose, children, foot, initialFocus }: { label: string; onClose: () => void; children: ReactNode; foot: ReactNode; initialFocus?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof el.showModal === "function") el.showModal();
    else el.setAttribute("open", "");
    if (initialFocus) el.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
    return () => {
      if (typeof el.close === "function" && el.open) el.close();
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
    // Only on open: later renders must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The dialog's styles (and the .nd tokens) are scoped under .nd.bd-layer; the page's own dialogs (add a plan,
  // rebalance preview) open outside the sheet's layer, so carry the scope with the dialog.
  return (
    <div className="nd bd-layer">
    <dialog
      ref={ref}
      className="bd-dlg"
      aria-label={label}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="bd-dlg-in">
        <div className="bd-grab" aria-hidden="true" />
        <div className="bd-dlg-top">
          <h2>{label}</h2>
          <button type="button" className="bd-x" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        </div>
        <div className="bd-dlg-body">{children}</div>
        <div className="bd-dlg-foot">{foot}</div>
      </div>
    </dialog>
    </div>
  );
}
