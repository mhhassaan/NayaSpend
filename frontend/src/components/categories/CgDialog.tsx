import { useEffect, useRef, type ReactNode } from "react";
import { CatIcon } from "./icons";

// A small modal on the native <dialog> (focus trap, Escape, inert page). Mounted means open; unmounting closes it and
// puts focus back where it was. Without showModal (jsdom) it falls back to a plain open dialog. The .nd tokens and the
// .cg styles are scoped, so the dialog carries its own wrapper.
export function CgDialog({ label, onClose, children, foot }: { label: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof el.showModal === "function") el.showModal();
    else el.setAttribute("open", "");
    return () => {
      if (typeof el.close === "function" && el.open) el.close();
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="nd tx cg cg-layer">
      <dialog
        ref={ref}
        className="cg-dlg"
        aria-label={label}
        onCancel={(e) => { e.preventDefault(); onClose(); }}
        onClick={(e) => { if (e.target === ref.current) onClose(); }}
      >
        <div className="cg-dlg-in">
          <div className="cg-dlg-top">
            <h2>{label}</h2>
            <button type="button" className="cg-x" aria-label="Close" onClick={onClose}><CatIcon name="close" size={20} /></button>
          </div>
          <div className="cg-dlg-body">{children}</div>
          {foot && <div className="cg-dlg-foot">{foot}</div>}
        </div>
      </dialog>
    </div>
  );
}
