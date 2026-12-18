// Referral links: https://<site>/?ref=CODE (or #/any-page?ref=CODE).
// The code is kept for 30 days so a later checkout is still credited, and each
// visit is reported once per browser session so the owner gets notified.

const KEY = "db_ref";
const SENT_KEY = "db_ref_sent";
const DAYS_30 = 30 * 24 * 3600 * 1000;

function codeFromUrl(): string | null {
  const search = new URLSearchParams(window.location.search).get("ref");
  const hashQuery = window.location.hash.split("?")[1] || "";
  const fromHash = new URLSearchParams(hashQuery).get("ref");
  const code = (fromHash || search || "").trim().toUpperCase();
  return /^[A-Z0-9_-]{3,20}$/.test(code) ? code : null;
}

/** Call on every page change. Saves a new ?ref= and reports the visit once. */
export async function captureReferral() {
  const code = codeFromUrl();
  if (!code) return;
  try { localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() })); } catch {}
  try {
    if (sessionStorage.getItem(SENT_KEY) === code) return;
    sessionStorage.setItem(SENT_KEY, code);
  } catch {}
  try {
    const { networkService } = await import("./services");
    const page = window.location.hash.replace(/^#/, "").split("?")[0] || "/";
    await networkService.referralClick(code, page);
  } catch { /* the visit just isn't counted */ }
}

/** The referral ID to credit at checkout, if one was used in the last 30 days. */
export function getReferral(): string | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const { code, at } = JSON.parse(raw);
    if (!code || Date.now() - Number(at) > DAYS_30) return undefined;
    return String(code);
  } catch { return undefined; }
}

export function referralLink(code: string) {
  return `${window.location.origin}/?ref=${encodeURIComponent(code)}`;
}
