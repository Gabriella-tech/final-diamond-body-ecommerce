// Diamond Project network UI shared by the member, envoy and nation dashboards:
// referral ID and link, referral stats, notifications, the forced password
// change, and the team table.

import { useEffect, useMemo, useState } from "react";
import { Button, Badge } from "./UI";
import { useApp, formatNGN } from "../store/store";
import { useRouter } from "../router";
import { clearTokens } from "../api/client";
import { networkService, type ReferralStats, type AppNotification, type TeamMember } from "../api/services";
import { referralLink } from "../api/referral";

const card = "bg-white rounded-2xl p-6 border border-gray-100";
const input = "w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#4A0E16] text-sm";

export function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="bg-white rounded-2xl p-5 border border-gray-100">
      <div className="text-xs text-gray-500 uppercase tracking-wider">{label}</div>
      <div className="font-display text-2xl font-bold mt-1">{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Referral ID, link and stats
// ---------------------------------------------------------------------------
export function ReferralPanel() {
  const { user, setUser, toast } = useApp();
  const [stats, setStats] = useState<ReferralStats | null>(null);
  const [code, setCode] = useState(user?.referralCode || "");
  const [saving, setSaving] = useState(false);

  const load = () => networkService.myReferrals().then(setStats).catch(() => {});
  useEffect(() => { load(); }, []);

  const current = stats?.referralCode || user?.referralCode || "";
  const link = current ? referralLink(current) : "";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const r = await networkService.setReferralCode(code);
      if (user) setUser({ ...user, referralCode: r.referralCode });
      setCode(r.referralCode);
      toast({ type: "success", message: "Referral ID saved" });
      load();
    } catch (err: any) {
      toast({ type: "error", message: err?.message || "Couldn't save your referral ID" });
    } finally { setSaving(false); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast({ type: "success", message: "Link copied" }); }
    catch { toast({ type: "info", message: link }); }
  };

  return (
    <div className="space-y-6">
      <div className={card}>
        <h3 className="font-display text-xl font-bold mb-1">My Referral ID</h3>
        <p className="text-sm text-gray-600 mb-4">
          Choose your ID and share your link. You're notified when someone opens it, and every order through it shows here and on your Diamond Project dashboard.
        </p>
        <form onSubmit={save} className="flex flex-col sm:flex-row gap-3">
          <input className={input} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="e.g. GRACE2026" maxLength={20} pattern="[A-Za-z0-9_\-]{3,20}"
            title="3-20 letters, numbers, - or _" required />
          <Button type="submit" disabled={saving}>{saving ? "Saving..." : current ? "Change ID" : "Create ID"}</Button>
        </form>
        {link && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3 bg-[#F5F5F5] rounded-xl p-3">
            <code className="text-sm break-all flex-1">{link}</code>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={copy}>Copy link</Button>
              <a className="text-sm font-semibold text-[#4A0E16] px-3 py-2"
                href={`https://wa.me/?text=${encodeURIComponent("Shop Diamond Body wellness products with my link: " + link)}`}
                target="_blank" rel="noreferrer">Share on WhatsApp</a>
            </div>
          </div>
        )}
      </div>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Stat label="Link visits" value={stats.clicks} hint={`${stats.clicks7d} in the last 7 days`} />
          <Stat label="Orders" value={stats.orders} />
          <Stat label="Sales (all)" value={formatNGN(stats.salesAll)} />
          <Stat label="Sales (paid)" value={formatNGN(stats.salesPaid)} />
        </div>
      )}

      {stats && stats.recentOrders.length > 0 && (
        <div className={card}>
          <h3 className="font-display text-lg font-bold mb-3">Orders through my link</h3>
          <div className="divide-y divide-gray-100">
            {stats.recentOrders.map((o) => (
              <div key={o.id} className="py-3 flex flex-wrap items-center gap-3 text-sm">
                <div className="flex-1 min-w-[160px]">
                  <div className="font-semibold">{o.orderNumber}</div>
                  <div className="text-xs text-gray-500">{o.customerName} • {new Date(o.createdAt).toLocaleString()}</div>
                </div>
                <Badge tone={o.paymentStatus === "PAID" ? "success" : "warning"}>{o.paymentStatus === "PAID" ? "Paid" : "Unpaid"}</Badge>
                <div className="font-bold text-[#4A0E16]">{formatNGN(Number(o.total))}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export function NotificationsPanel() {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  useEffect(() => {
    networkService.notifications().then((r) => {
      setItems(r.items);
      if (r.unread > 0) networkService.markRead().catch(() => {});
    }).catch(() => setItems([]));
  }, []);
  return (
    <div className={card}>
      <h3 className="font-display text-xl font-bold mb-4">Notifications</h3>
      {items === null ? <p className="text-sm text-gray-500">Loading…</p> :
        items.length === 0 ? <p className="text-sm text-gray-500">No notifications yet. Share your referral link to get started.</p> : (
          <div className="divide-y divide-gray-100">
            {items.map((n) => (
              <div key={n.id} className="py-3 flex gap-3">
                <div className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.readAt ? "bg-gray-300" : "bg-[#4A0E16]"}`} />
                <div className="flex-1">
                  <div className="text-sm font-semibold">{n.title}</div>
                  {n.body && <div className="text-sm text-gray-600">{n.body}</div>}
                  <div className="text-xs text-gray-400 mt-0.5">{new Date(n.createdAt).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  );
}

/** Unread count for a tab label. */
export function useUnreadCount() {
  const [n, setN] = useState(0);
  useEffect(() => { networkService.notifications().then((r) => setN(r.unread)).catch(() => {}); }, []);
  return n;
}

// ---------------------------------------------------------------------------
// Forced password change (accounts created with the default password)
// ---------------------------------------------------------------------------
export function ChangePasswordPrompt() {
  const { user, setUser, toast } = useApp();
  const { navigate } = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user?.mustChangePassword) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (next.length < 8) { setErr("Use at least 8 characters."); return; }
    if (next !== confirm) { setErr("The new passwords don't match."); return; }
    setBusy(true);
    try {
      const { authService } = await import("../api/services");
      await authService.changePassword(current, next);
      // The server signs out every device after a password change.
      clearTokens();
      setUser(null);
      toast({ type: "success", message: "Password changed. Please sign in with your new password." });
      navigate("/login");
    } catch (ex: any) {
      setErr(ex?.message || "Couldn't change your password.");
    } finally { setBusy(false); }
  };

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 mb-6">
      <h3 className="font-display text-lg font-bold mb-1">Please set your own password</h3>
      <p className="text-sm text-gray-700 mb-4">Your account was created with the default password. Choose a new one to keep your account safe.</p>
      <form onSubmit={submit} className="grid sm:grid-cols-4 gap-3">
        <input className={input} type="password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" />
        <input className={input} type="password" placeholder="New password (8+)" value={next} onChange={(e) => setNext(e.target.value)} required autoComplete="new-password" />
        <input className={input} type="password" placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password" />
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Change password"}</Button>
      </form>
      {err && <div className="text-xs text-red-600 mt-2">{err}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Team table (envoy's members)
// ---------------------------------------------------------------------------
export function TeamTable({ members }: { members: TeamMember[] }) {
  const [q, setQ] = useState("");
  const [rank, setRank] = useState("");
  const ranks = useMemo(() => Array.from(new Set(members.map((m) => m.rank || "Not set"))).sort(), [members]);
  const rows = useMemo(() => members.filter((m) =>
    (!rank || (m.rank || "Not set") === rank) &&
    (!q || `${m.fullName} ${m.email} ${m.phone || ""} ${m.referralCode || ""}`.toLowerCase().includes(q.toLowerCase()))
  ), [members, q, rank]);

  return (
    <div className={card}>
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center mb-4">
        <h3 className="font-display text-xl font-bold flex-1">My team ({members.length})</h3>
        <input className={input + " sm:max-w-xs"} placeholder="Search name, email, phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={input + " sm:max-w-[200px]"} value={rank} onChange={(e) => setRank(e.target.value)}>
          <option value="">All ranks</option>
          {ranks.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-gray-500 border-b border-gray-100">
              <th className="py-2 pr-3">Member</th><th className="py-2 pr-3">Rank</th><th className="py-2 pr-3">Referral ID</th>
              <th className="py-2 pr-3 text-right">Link visits</th><th className="py-2 pr-3 text-right">Orders</th><th className="py-2 text-right">Sales</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.slice(0, 500).map((m) => (
              <tr key={m.id}>
                <td className="py-2 pr-3"><div className="font-semibold">{m.fullName}</div><div className="text-xs text-gray-500">{m.email}{m.phone ? ` • ${m.phone}` : ""}</div></td>
                <td className="py-2 pr-3">{m.rank || "—"}</td>
                <td className="py-2 pr-3">{m.referralCode || <span className="text-gray-400">not set</span>}</td>
                <td className="py-2 pr-3 text-right">{m.clicks}</td>
                <td className="py-2 pr-3 text-right">{m.orders}</td>
                <td className="py-2 text-right font-semibold text-[#4A0E16]">{formatNGN(m.sales)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="text-sm text-gray-500 py-4">No members match.</p>}
        {rows.length > 500 && <p className="text-xs text-gray-500 py-2">Showing the first 500. Search to narrow down.</p>}
      </div>
    </div>
  );
}
