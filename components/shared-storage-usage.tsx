import { Database, Image as ImageIcon, House, Users, Sparkles } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { api, useShared } from "../lib/shared";

const response = z.object({
  stores: z.array(z.uuid()),
  databaseBytes: z.int().nonnegative().nullable(),
  databaseAtLeast: z.boolean(),
  imageBytes: z.int().nonnegative().nullable(),
  imageAtLeast: z.boolean(),
  measuredAt: z.iso.datetime(),
});
type Usage = z.infer<typeof response>;
const helpUsageResponse = z.object({
  usage: z.object({
    staffCount: z.int().nonnegative(),
    used: z.int().nonnegative(),
    limit: z.int().positive(),
    remaining: z.int().nonnegative(),
  }).refine(value => value.remaining === Math.max(0, value.limit - value.used)).nullable(),
});
type HelpUsage = NonNullable<z.infer<typeof helpUsageResponse>["usage"]>;
async function requestHelpUsage(session: string): Promise<HelpUsage | null> {
  try {
    const raw = await api<unknown>("accountHelpUsage", undefined, null, 15000, undefined, session);
    return localStorage.getItem("pos.session") === session ? helpUsageResponse.parse(raw).usage : null;
  } catch {
    return null;
  }
}
const databaseBenchmark = 1_000_000;
const imageBenchmark = 100_000_000;
const cacheLifetime = 5 * 60 * 1000;

// Keep one non-persistent cache entry scoped to the owned-store set and
// current session. Never reuse a signed-out user's estimate.
let cached: {
  scope: string;
  session: string;
  expires: number;
  result: Promise<Usage | null>;
} | undefined;
function requestUsage(scope: string, session: string) {
  if (cached?.scope === scope && cached.session === session && cached.expires > Date.now())
    return cached.result;
  const result = api<unknown>("accountStorageUsage", undefined, null, 15000, undefined, session)
    .then(value => {
      const parsed = response.parse(value);
      return JSON.stringify([...parsed.stores].sort()) === scope && localStorage.getItem("pos.session") === session
        ? parsed : null;
    })
    .catch(() => null);
  const entry = { scope, session, expires: Date.now() + cacheLifetime, result };
  cached = entry;
  void result.then(value => {
    // A failed request is not persisted as an apparently empty store.
    if (!value && cached === entry) entry.expires = Date.now() + 30000;
  });
  return result;
}
function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
const isOnline = () => navigator.onLine;
const serverOnline = () => true;

function Gauge({ label, icon: Icon, value, benchmark, loading, countLabel, daily = false }: {
  label: string;
  icon: typeof Database;
  value: number | null;
  benchmark: number;
  loading: boolean;
  countLabel?: string;
  daily?: boolean;
}) {
  const known = value !== null;
  const ratio = known ? Math.min(1, value / benchmark) : undefined;
  const warning = known && value >= benchmark * 0.8;
  const reached = known && value >= benchmark;
  const description = !known
    ? loading ? "確認中" : "現在確認できません"
    : reached ? daily ? "本日の利用枠に達しています" : "使用量が目安に達しています"
    : warning ? daily ? "本日の利用枠に近づいています" : "使用量が目安に近づいています"
    : daily ? "本日の利用枠内" : "目安の範囲内";
  return <div className="storage-usage-row" data-warning={warning ? "" : undefined}>
    <div className="storage-usage-label"><Icon size={21} aria-hidden="true"/><strong>{label}</strong>
      {daily && <span className="storage-usage-count">{countLabel ?? "—"}</span>}
    </div>
    <div className="storage-usage-track" role="progressbar" aria-label={label + "の使用状況"}
      aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={ratio === undefined ? undefined : Math.round(ratio * 100)}
      aria-valuetext={daily && known ? countLabel + "、" + description : description} data-unknown={!known ? "" : undefined}>
      {ratio !== undefined && <span className="storage-usage-fill" style={{width: (ratio * 100) + "%"}}/>}
    </div>
    {(!known || warning) && <small className="storage-usage-message" role={!known ? "status" : undefined}>{description}</small>}
  </div>;
}
function CountRow({ label, icon: Icon, count, unit }: {
  label: string; icon: typeof Database; count: number | null; unit: string;
}) {
  return <div className="storage-usage-row storage-count-row">
    <div className="storage-usage-label">
      <Icon size={21} aria-hidden="true"/><strong>{label}</strong>
      <span className="storage-usage-count">{count === null ? "—" : count.toLocaleString("ja-JP") + unit}</span>
    </div>
  </div>;
}
function UsageCard({ scope, session, enabled, storageEnabled, helpEnabled, storeCount, staffCount }: {
  scope: string; session: string; enabled: boolean; storageEnabled: boolean; helpEnabled: boolean;
  storeCount: number; staffCount: number;
}) {
  const [result, setResult] = useState<{session:string; value:Usage|null}>();
  const [help, setHelp] = useState<{session:string; value:HelpUsage|null}>();
  const title = useId();
  useEffect(() => {
    if (!storageEnabled || !storeCount || !session) return;
    let active = true;
    void requestUsage(scope, session).then(value => {
      if (active) setResult({session,value});
    });
    return () => { active = false; };
  }, [scope, session, storageEnabled, storeCount]);
  useEffect(() => {
    if (!helpEnabled || !session) return;
    let generation = 0;
    let midnight: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    async function refresh() {
      if (!alive || document.hidden || !navigator.onLine || localStorage.getItem("pos.session") !== session) return;
      const current = ++generation;
      const value = await requestHelpUsage(session);
      if (current === generation && alive) setHelp({session,value});
    }
    // Refresh only when needed, not by polling. A visible settings screen
    // crossing the JST day boundary must not keep yesterday's balance.
    function scheduleMidnight() {
      clearTimeout(midnight);
      const next = (Math.floor((Date.now() + 9 * 3600000) / 86400000) + 1) * 86400000 - 9 * 3600000;
      midnight = setTimeout(() => { void refresh(); scheduleMidnight(); }, Math.max(1, next - Date.now() + 500));
    }
    const onRefresh = () => { void refresh(); };
    void refresh();
    scheduleMidnight();
    window.addEventListener("focus", onRefresh);
    window.addEventListener("pos:help-usage-changed", onRefresh);
    document.addEventListener("visibilitychange", onRefresh);
    return () => {
      alive = false;
      generation++;
      clearTimeout(midnight);
      window.removeEventListener("focus", onRefresh);
      window.removeEventListener("pos:help-usage-changed", onRefresh);
      document.removeEventListener("visibilitychange", onRefresh);
    };
  }, [session, scope, helpEnabled, staffCount]);
  const visible = storageEnabled && result?.session === session ? result.value : null;
  const loading = storageEnabled && storeCount > 0 && result?.session !== session;
  const daily = helpEnabled && help?.session === session ? help.value : null;
  const dailyLoading = helpEnabled && help?.session !== session;
  const empty = enabled && storeCount === 0;
  return <section className="shared-storage-usage" aria-labelledby={title}>
    <h2 id={title}>ご利用状況</h2>
    <Gauge label="店舗データ" icon={Database} value={empty ? 0 : visible?.databaseBytes ?? null} benchmark={databaseBenchmark} loading={loading}/>
    <Gauge label="画像データ" icon={ImageIcon} value={empty ? 0 : visible?.imageBytes ?? null} benchmark={imageBenchmark} loading={loading}/>
    <CountRow label="共有店舗" icon={House} count={enabled ? storeCount : null} unit="店舗"/>
    <CountRow label="共有スタッフ" icon={Users} count={enabled ? daily?.staffCount ?? staffCount : null} unit="人"/>
    <Gauge label="AIチャット（本日）" icon={Sparkles} value={daily?.used ?? null} benchmark={daily?.limit ?? 1} loading={dailyLoading} daily
      countLabel={daily ? daily.used.toLocaleString("ja-JP") + " / " + daily.limit.toLocaleString("ja-JP") + "問" : undefined}/>
    <small>所有する共有店舗の合計です。スタッフは重複しない人数、AIチャットは管理者とスタッフで共有する本日の枠です（日本時間）。店舗・画像データは使用量の目安で、保存や会計を制限するものではありません。</small>
  </section>;
}

export function SharedStorageUsage({ preview = false }: { preview?: boolean }) {
  const { account, offline, error } = useShared();
  const online = useSyncExternalStore(subscribeOnline, isOnline, serverOnline);
  if (!account?.owner) return null;
  const owned = account.stores.filter(store => store.role === "owner").map(store => store.id).sort();
  if (!owned.length && !account.accountHelpUsage) return null;
  const scope = JSON.stringify(owned);
  const ownedIds = new Set(owned);
  const staffCount = new Set(account.members.filter(member => ownedIds.has(member.store) && (member.role === "staff" || member.role === "cashier")).map(member => member.staff)).size;
  const session = typeof window === "undefined" ? "" : localStorage.getItem("pos.session") ?? "";
  const enabled = Boolean(session && online && !offline && !error && !preview);
  const storageEnabled = account.accountStorageUsage === true && enabled;
  const helpEnabled = account.accountHelpUsage === true && enabled;
  // Remount on capability/connectivity/scope changes. Session-bound results
  // additionally prevent showing a previous user's balance after login changes.
  return <UsageCard key={scope + ":" + enabled + ":" + storageEnabled + ":" + helpEnabled} scope={scope} session={session}
    enabled={enabled} storageEnabled={storageEnabled} helpEnabled={helpEnabled}
    storeCount={owned.length} staffCount={staffCount}/>;
}
