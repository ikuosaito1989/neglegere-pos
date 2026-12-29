import { Database, Image as ImageIcon, House, Users, Sparkles } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { BackHeading } from "./back-heading";
import { z } from "zod";
import { api, useShared, type Account } from "../lib/shared";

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
// Issue #211: provisional free-plan benchmarks, not enforcement limits.
const freePlan = {
  databaseBytes: 1_000_000,
  imageBytes: 100_000_000,
  stores: 1,
  members: 3, // includes the single owner
  aiQuestions: 10,
} as const;
const staffBenchmark = freePlan.members - 1;
const formatCount = (value: number | null, benchmark: number, unit: string) =>
  value === null ? undefined : value.toLocaleString("ja-JP") + " / " + benchmark.toLocaleString("ja-JP") + unit;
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

function Gauge({ label, icon: Icon, value, benchmark, loading, countLabel, showCount = false, actualLimit = false }: {
  label: string;
  icon: typeof Database;
  value: number | null;
  benchmark: number;
  loading: boolean;
  countLabel?: string;
  showCount?: boolean;
  actualLimit?: boolean;
}) {
  const known = value !== null;
  const ratio = known ? Math.min(1, value / benchmark) : undefined;
  const warning = known && value >= benchmark * 0.8;
  const reached = known && value >= benchmark;
  const description = !known
    ? loading ? "確認中" : "現在確認できません"
    : reached ? actualLimit ? "AIの利用枠に達しています" : "使用量が目安に達しています"
    : warning ? actualLimit ? "AIの利用枠に近づいています" : "使用量が目安に近づいています"
    : actualLimit ? "利用枠の範囲内" : "目安の範囲内";
  return <div className="storage-usage-row" data-warning={warning ? "" : undefined}>
    <div className="storage-usage-label"><Icon size={21} aria-hidden="true"/><strong>{label}</strong>
      {showCount && <span className="storage-usage-count">{countLabel ?? "—"}</span>}
    </div>
    <div className="storage-usage-track" role="progressbar" aria-label={label + "の使用状況"}
      aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={ratio === undefined ? undefined : Math.round(ratio * 100)}
      aria-valuetext={showCount && known && countLabel ? countLabel + "、" + description : description} data-unknown={!known ? "" : undefined}>
      {ratio !== undefined && <span className="storage-usage-fill" style={{width: (ratio * 100) + "%"}}/>}
    </div>
    {(!known || warning) && <small className="storage-usage-message" role={!known ? "status" : undefined}>{description}</small>}
  </div>;
}
export type PreparedUsage={scope:string;session:string;storage?:Usage|null;help?:HelpUsage|null};
export async function prepareUsage(account:Account|null):Promise<PreparedUsage|undefined>{
  if(!canSeeSharedStorageUsage(account))return;
  const session=localStorage.getItem("pos.session")??"";
  const scope=JSON.stringify(account.stores.filter(s=>s.role==="owner").map(s=>s.id).sort());
  const [storage,help]=await Promise.all([account.accountStorageUsage&&session?requestUsage(scope,session):undefined,account.accountHelpUsage&&session?requestHelpUsage(session):undefined]);
  if(localStorage.getItem("pos.session")!==session)return;
  return {scope,session,storage,help};
}
function UsageCard({ scope, session, enabled, storageEnabled, helpEnabled, storeCount, staffCount, onBack,prepared }: {
  scope: string; session: string; enabled: boolean; storageEnabled: boolean; helpEnabled: boolean;
  storeCount: number; staffCount: number; onBack?: () => void;prepared?:PreparedUsage;
}) {
  const [result, setResult] = useState<{session:string; value:Usage|null}|undefined>(prepared&&prepared.scope===scope&&prepared.session===session&&prepared.storage!==undefined?{session,value:prepared.storage}:undefined);
  const [help, setHelp] = useState<{session:string; value:HelpUsage|null}|undefined>(prepared&&prepared.scope===scope&&prepared.session===session&&prepared.help!==undefined?{session,value:prepared.help}:undefined);
  useEffect(() => {
    if (!storageEnabled || !session) return;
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
    if(prepared?.session!==session||prepared.scope!==scope||prepared.help===undefined)void refresh();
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
  }, [session, scope, helpEnabled, staffCount,prepared]);
  const visible = storageEnabled && result?.session === session ? result.value : null;
  const loading = storageEnabled && result?.session !== session;
  const daily = helpEnabled && help?.session === session ? help.value : null;
  const dailyLoading = helpEnabled && help?.session !== session;
  const empty = enabled && storeCount === 0;
  const storesUsed = enabled ? storeCount : null;
  const staffUsed = enabled ? daily?.staffCount ?? staffCount : null;
  return <section className="shared-storage-usage" aria-label="ご利用状況">
    {onBack ? <BackHeading title="ご利用状況" onBack={onBack} /> : <h2>ご利用状況</h2>}
    <Gauge label="店舗データ" icon={Database} value={visible?.databaseBytes ?? null} benchmark={freePlan.databaseBytes} loading={loading}/>
    <Gauge label="画像データ" icon={ImageIcon} value={empty ? 0 : visible?.imageBytes ?? null} benchmark={freePlan.imageBytes} loading={loading}/>
    <Gauge label="共有店舗" icon={House} value={storesUsed} benchmark={freePlan.stores} loading={false} showCount
      countLabel={formatCount(storesUsed, freePlan.stores, "店舗")}/>
    <Gauge label="共有スタッフ" icon={Users} value={staffUsed} benchmark={staffBenchmark} loading={false} showCount
      countLabel={formatCount(staffUsed, staffBenchmark, "人")}/>
    <Gauge label="AIチャット（本日）" icon={Sparkles} value={daily?.used ?? null} benchmark={daily?.limit ?? freePlan.aiQuestions} loading={dailyLoading} showCount actualLimit
      countLabel={daily ? formatCount(daily.used, daily.limit, "問") : undefined}/>
    {daily && daily.limit !== freePlan.aiQuestions && <small className="storage-usage-actual-limit">現在のAI利用枠：{daily.limit.toLocaleString("ja-JP")}問／日（残り{daily.remaining.toLocaleString("ja-JP")}問）</small>}
    <small>無料枠の目安です。店舗データには所有する全共有店舗のチャット履歴と本人の個人用履歴も含みます。スタッフは重複を除き、管理者を含めて3人が目安です。AIチャットは実際の利用枠を表示し、日本時間で毎日リセットされます。その他の項目は目安を超えても現在の利用は制限されません。</small>
  </section>;
}

export function canSeeSharedStorageUsage(account: Account | null): account is Account {
  return Boolean(account?.owner && (account.accountHelpUsage || account.stores.some(store => store.role === "owner")));
}

export function SharedStorageUsage({ preview = false, onBack,prepared }: { preview?: boolean; onBack?: () => void;prepared?:PreparedUsage }) {
  const { account, offline, error } = useShared();
  const online = useSyncExternalStore(subscribeOnline, isOnline, serverOnline);
  if (!canSeeSharedStorageUsage(account)) return null;
  const owned = account.stores.filter(store => store.role === "owner").map(store => store.id).sort();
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
    storeCount={owned.length} staffCount={staffCount} onBack={onBack} prepared={prepared}/>;
}
