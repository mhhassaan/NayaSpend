import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountApi, type AccountData, type NotificationKey } from "../api/account";
import { describeError, errorText } from "../api/errors";
import { Button, Modal, showError, showSuccess } from "../components";
import { Segmented } from "../components/AccountMenu";
import { BellIcon, DeviceIcon, LockIcon, MailIcon, PhoneIcon, SunIcon, TagIcon, UserIcon } from "../components/icons";
import { initialOf } from "../lib/session";
import { useDisplay, type ModePref, type SidebarPref } from "../lib/display";
import budgetBuffer from "../assets/dashboard/budget-buffer-t.webp";

const TABS = [
  ["profile", "Profile", UserIcon],
  ["gmail", "Gmail connection", MailIcon],
  ["notifications", "Notifications", BellIcon],
  ["appearance", "Appearance", SunIcon],
  ["devices", "Devices", DeviceIcon],
  ["categories", "Remembered categories", TagIcon],
  ["data", "Data and privacy", LockIcon],
] as const;
type TabId = (typeof TABS)[number][0];

const action = "inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 py-2 text-[14px] font-medium text-text-primary motion-safe:transition-transform motion-safe:active:scale-[0.97] [@media(hover:hover)]:hover:bg-silver-frost disabled:opacity-50";
const dangerAction = "inline-flex min-h-11 items-center justify-center rounded-md border border-danger px-4 py-2 text-[14px] font-medium text-danger motion-safe:transition-transform motion-safe:active:scale-[0.97] disabled:opacity-50";
const panelCard = "grid gap-4 rounded-xl border border-border bg-bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6";

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function relativeTime(iso: string | null): string {
  if (!iso) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function Row({ title, children, hint }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 first:border-t-0 first:pt-0">
      <div className="min-w-[200px] flex-1">
        <p className="text-[14px] font-medium text-text-primary">{title}</p>
        {hint && <p className="text-[13px] text-text-secondary">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function ConfirmDialog({ open, title, children, confirmLabel, onConfirm, onClose, pending, typeToConfirm }: {
  open: boolean; title: string; children: ReactNode; confirmLabel: string; pending: boolean;
  onConfirm: () => void; onClose: () => void; typeToConfirm?: string;
}) {
  const [typed, setTyped] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setTyped(""); setTimeout(() => inputRef.current?.focus(), 50); } }, [open]);
  const ready = !typeToConfirm || typed.trim() === typeToConfirm;
  return (
    <Modal open={open} onClose={onClose}>
      <div className="grid w-[min(460px,calc(100vw-32px))] gap-3" aria-label={title}>
        <h2 className="font-display text-[20px] font-semibold text-text-primary">{title}</h2>
        <div className="grid gap-2 text-[14px] text-text-secondary">{children}</div>
        {typeToConfirm && (
          <label className="grid gap-1 text-[13px] text-text-secondary">
            Type {typeToConfirm} to confirm
            <input ref={inputRef} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done"
              className="min-h-11 rounded-md border border-border bg-bg-surface px-3 text-[16px] text-text-primary" />
          </label>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" className={action} onClick={onClose}>Cancel</button>
          <button type="button" className="inline-flex min-h-11 items-center rounded-md bg-hot-red px-4 py-2 text-[14px] font-semibold text-hyper-white disabled:opacity-50"
            disabled={!ready || pending} onClick={onConfirm}>{pending ? "Working…" : confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ panels ------------------------------ */

function ProfilePanel({ data }: { data: AccountData }) {
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Profile</h2>
      <div className="field"><span className="fl">Name</span><div className="ro"><span>{data.profile.displayName}</span><small>From Google</small></div></div>
      <div className="field"><span className="fl">Email</span><div className="ro"><span className="[overflow-wrap:anywhere]">{data.profile.email}</span><small>From Google</small></div></div>
      {new Date(data.profile.createdAt).getFullYear() > 2000 && <Row title="Member since"><span className="text-[15px]">{longDate(data.profile.createdAt)}</span></Row>}
      <p className="text-[13px] text-text-secondary">Your name, email and photo come from Google. Change them in your Google account and they update here the next time you sign in.</p>
    </div>
  );
}

function GmailPanel({ data }: { data: AccountData }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const status = data.gmail.status;
  const disconnect = useMutation({
    mutationFn: accountApi.disconnectGmail,
    onSuccess: async () => { setConfirming(false); showSuccess("Gmail disconnected. Everything already captured stays in your account."); await queryClient.invalidateQueries({ queryKey: ["account"] }); },
    onError: (err) => { setConfirming(false); showError(errorText(err, "Try disconnecting again.")); },
  });
  return (
    <div className={panelCard}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-[20px] font-semibold">Gmail connection</h2>
        {status === "connected" && <span className="chip ok">Connected</span>}
        {status === "needs_reconnect" && <span className="chip warn">Needs reconnect</span>}
        {status === "not_connected" && <span className="chip quiet">Not connected</span>}
      </div>
      <p className="text-[14px] text-text-secondary">NayaSpend reads NayaPay emails only, and read-only. It cannot send, change or delete any email.</p>
      {status === "connected" && (
        <>
          <Row title="Last captured" hint={`Last successful check ${relativeTime(data.gmail.lastSuccessfulRun)}`}>
            <Link className={action} to="/capture-health">Open capture health</Link>
          </Row>
          <Row title="Disconnect Gmail" hint="Stops capturing. Everything already captured stays in your account.">
            <button type="button" className={dangerAction} onClick={() => setConfirming(true)}>Disconnect</button>
          </Row>
        </>
      )}
      {status === "needs_reconnect" && (
        <>
          <p className="text-[14px] text-text-primary">Gmail access has expired or was revoked, so capturing is paused. Transactions already added remain in your account.</p>
          {data.gmail.errorDetail && (
            <details className="text-[13px] text-text-secondary"><summary className="min-h-11 cursor-pointer py-2">Technical details</summary><p className="[overflow-wrap:anywhere]">{data.gmail.errorDetail}</p></details>
          )}
          <Row title="Reconnect" hint="You will approve read-only access again on Google's page.">
            <a className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 py-2 text-[14px] font-semibold text-[var(--color-on-accent,#1e141e)]" href={accountApi.connectUrl(true)}>Reconnect Gmail</a>
          </Row>
        </>
      )}
      {status === "not_connected" && (
        <Row title="Connect Gmail" hint="You will approve read-only access on Google's page.">
          <a className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 py-2 text-[14px] font-semibold text-[var(--color-on-accent,#1e141e)]" href={accountApi.connectUrl(false)}>Connect Gmail</a>
        </Row>
      )}
      <ConfirmDialog open={confirming} title="Disconnect Gmail?" confirmLabel="Disconnect" pending={disconnect.isPending}
        onConfirm={() => disconnect.mutate()} onClose={() => setConfirming(false)}>
        <p>NayaSpend stops capturing new purchases. Everything already captured stays in your account, and you can reconnect any time.</p>
      </ConfirmDialog>
    </div>
  );
}

const NOTIFICATION_ROWS: [NotificationKey, string, string][] = [
  ["budgetAlerts", "Budget alerts", "When a category reaches 80% and again at 100% of its plan."],
  ["billReminders", "Bill reminders", "A few days before a bill is due."],
  ["captureProblems", "Capture problems", "If Gmail needs reconnecting or capture stops."],
  ["trialCheckins", "Free-trial check-ins", "A nudge after a card is saved with a merchant. Off by default."],
];

function NotificationsPanel({ data }: { data: AccountData }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (changes: Partial<Record<NotificationKey, boolean>>) => accountApi.setNotifications(changes),
    onMutate: async (changes) => {
      await queryClient.cancelQueries({ queryKey: ["account"] });
      const previous = queryClient.getQueryData<AccountData>(["account"]);
      if (previous) queryClient.setQueryData<AccountData>(["account"], { ...previous, notifications: { ...previous.notifications, ...changes } });
      return { previous };
    },
    onError: (err, _changes, context) => {
      if (context?.previous) queryClient.setQueryData(["account"], context.previous);
      showError(errorText(err, "Your setting was not saved. Try again."));
    },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["account"] }); },
  });
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Notifications</h2>
      {NOTIFICATION_ROWS.map(([key, title, hint]) => (
        <Row key={key} title={title} hint={hint}>
          <button type="button" role="switch" aria-checked={data.notifications[key]} aria-label={title} className="switch"
            onClick={() => toggle.mutate({ [key]: !data.notifications[key] })} />
        </Row>
      ))}
      <Row title="Sent to" hint="Your sign-in email"><span className="text-[15px] [overflow-wrap:anywhere]">{data.profile.email}</span></Row>
    </div>
  );
}

function AppearancePanel() {
  const display = useDisplay();
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Appearance</h2>
      <Row title="Mode" hint="Auto follows your device's setting.">
        <Segmented<ModePref> label="Mode" value={display.mode} onChange={display.setMode} options={[["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]]} />
      </Row>
      <Row title="Sidebar" hint="Auto-retract shows only icons and opens when you point at it. Phones always use the bottom tabs.">
        <Segmented<SidebarPref> label="Sidebar" value={display.sidebar} onChange={display.setSidebar} options={[["pinned", "Pinned"], ["rail", "Auto-retract"]]} />
      </Row>
      <Row title="Currency" hint="All amounts are in Pakistani rupees."><span className="chip quiet">PKR</span></Row>
      <Row title="Time zone" hint="Dates follow Karachi time."><span className="chip quiet">Asia/Karachi</span></Row>
    </div>
  );
}

function DevicesPanel({ data }: { data: AccountData }) {
  const queryClient = useQueryClient();
  const [confirmingAll, setConfirmingAll] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["account"] });
  const revoke = useMutation({
    mutationFn: accountApi.revokeSession,
    onSuccess: async () => { showSuccess("Signed out that device."); await refresh(); },
    onError: (err) => showError(errorText(err, "Try again.")),
  });
  const revokeOthers = useMutation({
    mutationFn: accountApi.revokeOthers,
    onSuccess: async (result) => { setConfirmingAll(false); showSuccess(`Signed out ${result.signedOut} other device${result.signedOut === 1 ? "" : "s"}.`); await refresh(); },
    onError: (err) => { setConfirmingAll(false); showError(errorText(err, "Try again.")); },
  });
  const others = data.sessions.filter((s) => !s.current).length;
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Devices</h2>
      <ul className="grid">
        {data.sessions.map((s) => (
          <li key={s.handle} className="flex items-center gap-3 border-t border-border py-3 first:border-t-0">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-silver-frost text-text-primary">{/iPhone|Android/.test(s.device) ? <PhoneIcon /> : <DeviceIcon />}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium">{s.device} {s.current && <span className="chip ok ml-1">This device</span>}</p>
              <p className="text-[13px] text-text-secondary">Signed in {relativeTime(s.createdAt)}</p>
            </div>
            {!s.current && <button type="button" className={action} disabled={revoke.isPending} onClick={() => revoke.mutate(s.handle)}>Sign out</button>}
          </li>
        ))}
      </ul>
      {others > 0 ? (
        <Row title="Sign out everywhere else" hint={`${others} other device${others === 1 ? "" : "s"} will need to sign in again.`}>
          <button type="button" className={dangerAction} onClick={() => setConfirmingAll(true)}>Sign out others</button>
        </Row>
      ) : <p className="text-[13px] text-text-secondary">Only this device is signed in.</p>}
      <ConfirmDialog open={confirmingAll} title="Sign out of other devices?" confirmLabel="Sign out others" pending={revokeOthers.isPending}
        onConfirm={() => revokeOthers.mutate()} onClose={() => setConfirmingAll(false)}>
        <p>Every device except this one will be signed out and will need to sign in with Google again.</p>
      </ConfirmDialog>
    </div>
  );
}

function CategoriesPanel({ data }: { data: AccountData }) {
  const queryClient = useQueryClient();
  const forget = useMutation({
    mutationFn: accountApi.deleteRule,
    onSuccess: async () => { showSuccess("Forgotten. That merchant will use its default category next time."); await queryClient.invalidateQueries({ queryKey: ["account"] }); },
    onError: (err) => showError(errorText(err, "Try again.")),
  });
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Remembered categories</h2>
      {data.rules.length === 0 ? (
        <p className="text-[14px] text-text-secondary">No remembered categories yet. When you change a category and choose to use it for the merchant, it appears here.</p>
      ) : (
        <>
          <p className="text-[14px] text-text-secondary">NayaSpend remembers the category you chose for a merchant and uses it next time.</p>
          <ul>
            {data.rules.map((r) => (
              <li key={r.id} className="flex items-center gap-3 border-t border-border py-2 first:border-t-0">
                <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{r.vendor}</span>
                <span className="chip quiet">{r.category}</span>
                <button type="button" className={action} aria-label={`Forget ${r.vendor}`} disabled={forget.isPending} onClick={() => forget.mutate(r.id)}>Forget</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function DataPanel() {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const wipe = useMutation({
    mutationFn: () => accountApi.deleteData("DELETE"),
    onSuccess: async () => { setConfirming(false); showSuccess("Your data was deleted."); await queryClient.invalidateQueries(); },
    onError: (err) => { setConfirming(false); showError(errorText(err, "Nothing was removed. Try again.")); },
  });
  return (
    <div className={panelCard}>
      <h2 className="font-display text-[20px] font-semibold">Data and privacy</h2>
      <p className="text-[14px] text-text-secondary">NayaSpend keeps the purchases captured from NayaPay emails, statements you upload, and your budgets, bills and subscriptions. It never stores the content of other emails.</p>
      <Row title="Export my data" hint="A CSV of your purchases, or a full JSON copy.">
        <span className="flex gap-2">
          <a className={action} href={accountApi.exportUrl("csv")} download>Download CSV</a>
          <a className={action} href={accountApi.exportUrl("json")} download>Download JSON</a>
        </span>
      </Row>
      <div className="grid gap-2 rounded-lg border border-danger p-4" style={{ background: "var(--color-warn-bg, transparent)" }}>
        <h3 className="font-display text-[16px] font-semibold text-danger">Delete my data</h3>
        <p className="text-[14px] text-text-primary">Removes your purchases, budgets, bills, subscriptions and remembered categories, and disconnects Gmail. This cannot be undone.</p>
        <div><button type="button" className={dangerAction} onClick={() => setConfirming(true)}>Delete my data…</button></div>
      </div>
      <ConfirmDialog open={confirming} title="Delete all your data?" confirmLabel="Delete everything" typeToConfirm="DELETE" pending={wipe.isPending}
        onConfirm={() => wipe.mutate()} onClose={() => setConfirming(false)}>
        <p>This permanently removes your purchases, budgets, bills, subscriptions and remembered categories, and disconnects Gmail. It cannot be undone.</p>
        <p>Tip: export your data first if you might want it later.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ------------------------------ page ------------------------------ */

function SideCard({ className = "" }: { className?: string }) {
  return (
    <aside className={`rounded-xl p-6 ${className}`} style={{ background: "var(--color-tint, #ffe6ef)" }}>
      <img src={budgetBuffer} alt="" width={96} height={96} className="mb-4 h-24 w-24 object-contain" />
      <h2 className="font-display text-[20px] font-semibold text-text-primary">Yours to change, any time.</h2>
      <p className="mt-2 text-[14px] text-text-secondary">Everything here is reversible except deleting your data, which asks you to type DELETE first.</p>
      <ul className="mt-3 grid list-disc gap-2 pl-5 text-[14px] text-text-secondary">
        <li>NayaSpend reads NayaPay emails only, read-only.</li>
        <li>Notifications go to your sign-in email.</li>
        <li>Changes save as you make them.</li>
      </ul>
    </aside>
  );
}

export function Account() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab: TabId = TABS.some(([id]) => id === requested) ? (requested as TabId) : "profile";
  const query = useQuery({ queryKey: ["account"], queryFn: accountApi.get });

  if (query.isError) {
    const { title, message, hint } = describeError(query.error, "Try again.");
    return (
      <div className="mx-auto max-w-[760px] py-10" role="alert">
        <h1 className="font-display text-[28px] font-semibold">{title}</h1>
        <p className="mt-2 text-text-secondary">{message} {hint}</p>
        <div className="mt-4"><Button onClick={() => query.refetch()}>Try again</Button></div>
      </div>
    );
  }
  const data = query.data;
  const panels: Record<TabId, ReactNode> = data ? {
    profile: <ProfilePanel data={data} />,
    gmail: <GmailPanel data={data} />,
    notifications: <NotificationsPanel data={data} />,
    appearance: <AppearancePanel />,
    devices: <DevicesPanel data={data} />,
    categories: <CategoriesPanel data={data} />,
    data: <DataPanel />,
  } : ({} as Record<TabId, ReactNode>);

  return (
    <div className="w-full px-[calc(clamp(24px,3vw,80px)-1rem)] pt-[calc(clamp(24px,2.4vw,64px)-1rem)]">
      <header>
        <h1 className="font-display text-[clamp(25px,1.85vw,43px)] font-semibold tracking-[-0.04em] text-text-primary">Account settings</h1>
        <p className="mt-1 text-[14px] text-text-secondary">Pick a section. Changes save as you make them.</p>
      </header>

      <div className="mt-6 flex items-center gap-5 rounded-xl border border-border bg-bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
        <span className="avatar avatar-lg" aria-hidden="true">{initialOf(data?.profile.displayName)}</span>
        <div className="min-w-0">
          <h2 className="font-display text-[clamp(22px,1.6vw,34px)] font-semibold [overflow-wrap:anywhere]">{data?.profile.displayName ?? "Loading…"}</h2>
          <p className="text-[14px] text-text-secondary [overflow-wrap:anywhere]">{data?.profile.email ?? ""}</p>
          {data && (
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="chip">Signed in with Google</span>
              {new Date(data.profile.createdAt).getFullYear() > 2000 && <span className="chip quiet">Member since {new Date(data.profile.createdAt).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</span>}
              {data.gmail.status === "connected" && <span className="chip ok">Gmail connected</span>}
              {data.gmail.status === "needs_reconnect" && <span className="chip warn">Gmail needs reconnecting</span>}
              {data.gmail.status === "not_connected" && <span className="chip quiet">Gmail not connected</span>}
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(220px,260px)_minmax(0,1fr)] xl:gap-10">
        <div className="grid content-start gap-6">
          <div className="vtabs grid gap-1 lg:sticky lg:top-6" role="tablist" aria-label="Account sections" aria-orientation="vertical">
            {TABS.map(([id, label, Icon]) => (
              <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`}
                onClick={() => setParams(id === "profile" ? {} : { tab: id }, { replace: true })}>
                <Icon />{label}
              </button>
            ))}
          </div>
          <SideCard className="hidden lg:block" />
        </div>
        <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-w-0">
          {data ? panels[tab] : <div className={panelCard} aria-busy="true"><div className="h-6 w-40 animate-pulse rounded bg-silver-frost" /><div className="h-4 w-full animate-pulse rounded bg-silver-frost" /><div className="h-4 w-2/3 animate-pulse rounded bg-silver-frost" /></div>}
        </section>
      </div>
      <SideCard className="mt-6 lg:hidden" />
    </div>
  );
}
