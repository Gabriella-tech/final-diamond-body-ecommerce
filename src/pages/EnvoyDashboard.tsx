import { useEffect, useState } from "react";
import { Container, Button } from "../components/UI";
import { useApp, formatNGN } from "../store/store";
import { Link, parseRoute, useRouter } from "../router";
import { clearTokens } from "../api/client";
import { networkService, type TeamReport } from "../api/services";
import { ReferralPanel, NotificationsPanel, ChangePasswordPrompt, TeamTable, Stat, useUnreadCount } from "../components/Network";

type Tab = "team" | "referrals" | "notifications";

export function EnvoyDashboard() {
  const { user, setUser, toast } = useApp();
  const { path, navigate } = useRouter();
  const { params } = parseRoute(path);
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "team");
  const [data, setData] = useState<({ envoy: { name: string; nation: string | null } } & TeamReport) | null>(null);
  const [error, setError] = useState("");
  const unread = useUnreadCount();

  useEffect(() => {
    if (!user) return;
    networkService.envoyOverview().then(setData).catch((e) => setError(e?.message || "Couldn't load your team"));
  }, [user?.id]);

  if (!user || (user.role !== "envoy" && user.role !== "admin" && user.role !== "super_admin")) {
    return (
      <Container className="py-24 text-center">
        <h2 className="font-display text-3xl font-bold mb-4">Envoy dashboard</h2>
        <p className="text-gray-600 mb-6">Sign in with your envoy account to see your team.</p>
        <Link to="/login"><Button>Sign In</Button></Link>
      </Container>
    );
  }

  const tabs: { k: Tab; l: string }[] = [
    { k: "team", l: "My Team" },
    { k: "referrals", l: "My Referrals" },
    { k: "notifications", l: `Notifications${unread ? ` (${unread})` : ""}` },
  ];
  const t = data?.totals;

  return (
    <div className="bg-[#F5F5F5] min-h-screen">
      <Container className="py-10">
        <div className="bg-gradient-to-r from-[#4A0E16] to-[#6b1722] rounded-3xl p-6 sm:p-8 text-white mb-6">
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
            <div>
              <div className="text-xs uppercase tracking-wider text-white/70 mb-1">Envoy Dashboard</div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold">{data?.envoy.name || user.name}</h1>
              <p className="text-white/80 text-sm mt-1">{[data?.envoy.nation || user.nationName, user.rank].filter(Boolean).join(" • ")}</p>
            </div>
            <button
              onClick={() => { clearTokens(); navigate("/"); setTimeout(() => { setUser(null); toast({ type: "info", message: "Signed out" }); }, 0); }}
              className="self-start sm:self-auto px-4 py-2 bg-white/10 hover:bg-white/20 rounded-full text-sm font-semibold">
              Sign out
            </button>
          </div>
        </div>

        <ChangePasswordPrompt />

        <div className="flex gap-2 mb-6 overflow-x-auto">
          {tabs.map((x) => (
            <button key={x.k} onClick={() => { setTab(x.k); navigate(`/dashboard/envoy?tab=${x.k}`); }}
              className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap ${tab === x.k ? "bg-[#4A0E16] text-white" : "bg-white text-gray-700 border border-gray-200"}`}>
              {x.l}
            </button>
          ))}
        </div>

        {tab === "team" && (
          <div className="space-y-6">
            {error && <div className="bg-red-50 text-red-700 rounded-xl p-4 text-sm">{error}</div>}
            {!data && !error && <p className="text-gray-500 text-sm">Loading your team…</p>}
            {t && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  <Stat label="Members" value={t.members} />
                  <Stat label="Members selling" value={t.activeSellers} />
                  <Stat label="Team orders" value={t.orders} />
                  <Stat label="Team sales" value={formatNGN(t.sales)} hint={`${formatNGN(t.salesPaid)} paid`} />
                  <Stat label="Link visits" value={t.clicks} />
                </div>
                <div className="bg-white rounded-2xl p-6 border border-gray-100">
                  <h3 className="font-display text-lg font-bold mb-3">Members by rank</h3>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(data!.byRank).sort((a, b) => b[1] - a[1]).map(([r, n]) => (
                      <span key={r} className="px-3 py-1.5 rounded-full bg-[#F5F5F5] text-sm"><b>{n}</b> {r}</span>
                    ))}
                  </div>
                </div>
                <TeamTable members={data!.members} />
              </>
            )}
          </div>
        )}
        {tab === "referrals" && <ReferralPanel />}
        {tab === "notifications" && <NotificationsPanel />}
      </Container>
    </div>
  );
}
