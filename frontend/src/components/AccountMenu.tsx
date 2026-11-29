import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useDisplay, type ModePref, type SidebarPref } from "../lib/display";
import { initialOf, useSessionUser } from "../lib/session";
import { SignOutIcon, UserIcon } from "./icons";

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="seg">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

// The account block at the bottom of the sidebar: avatar + name, opening a menu
// with account settings, appearance and sidebar quick switches, and sign out.
export function AccountMenu({ onSignOut }: { onSignOut: () => void }) {
  const user = useSessionUser();
  const display = useDisplay();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const name = user?.displayName ?? "Your account";
  const email = user?.email ?? "Signed in";

  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="acct-wrap" ref={wrapRef} data-menu-open={open}>
      <button ref={triggerRef} type="button" className="acct-button" aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" title={user ? `${name} (${email})` : "Account menu"} onClick={() => setOpen((v) => !v)}>
        <span className="avatar" aria-hidden="true">{initialOf(user?.displayName)}</span>
        <span className="acct-text"><b>{name}</b><small>{email}</small></span>
      </button>
      {createPortal(
      <div className="acct-menu" ref={menuRef} role="menu" aria-label="Account" data-open={open}>
        <div className="who">
          <span className="avatar" aria-hidden="true">{initialOf(user?.displayName)}</span>
          <div><b>{name}</b><small>{user?.email ?? ""}</small></div>
        </div>
        <Link to="/account" role="menuitem" className="menu-item" tabIndex={open ? 0 : -1}><UserIcon />Account settings</Link>
        <div className="quick">
          <label>Appearance</label>
          <Segmented<ModePref> label="Appearance" value={display.mode} onChange={display.setMode} options={[["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]]} />
          <div className="sidebar-pref grid gap-2">
            <label>Sidebar</label>
            <Segmented<SidebarPref> label="Sidebar" value={display.sidebar} onChange={display.setSidebar} options={[["pinned", "Pinned"], ["rail", "Auto-retract"]]} />
          </div>
        </div>
        <button type="button" role="menuitem" className="menu-item" tabIndex={open ? 0 : -1} onClick={onSignOut}><SignOutIcon />Sign out</button>
      </div>,
      document.body,
      )}
    </div>
  );
}

export { Segmented };
