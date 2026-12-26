import { Database, Image as ImageIcon } from "lucide-react";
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
function requestUsage(scope: string) {
  const session = localStorage.getItem("pos.session");
  if (!session) return Promise.resolve(null);
  if (cached?.scope === scope && cached.session === session && cached.expires > Date.now())
    return cached.result;
  const result = api<unknown>("accountStorageUsage", undefined, null, 15000)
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

function Gauge({ label, icon: Icon, bytes, benchmark, loading }: {
  label: string;
  icon: typeof Database;
  bytes: number | null;
  benchmark: number;
  loading: boolean;
}) {
  const known = bytes !== null;
  const ratio = known ? Math.min(1, bytes / benchmark) : undefined;
  const warning = known && bytes >= benchmark * 0.8;
  const reached = known && bytes >= benchmark;
  const description = !known
    ? loading ? "確認中" : "現在確認できません"
    : reached ? "使用量が目安に達しています"
    : warning ? "使用量が目安に近づいています"
    : "目安の範囲内";
  return <div className="storage-usage-row" data-warning={warning ? "" : undefined}>
    <div className="storage-usage-label"><Icon size={21} aria-hidden="true"/><strong>{label}</strong></div>
    <div className="storage-usage-track" role="progressbar" aria-label={label + "の使用状況"}
      aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={ratio === undefined ? undefined : Math.round(ratio * 100)}
      aria-valuetext={description} data-unknown={!known ? "" : undefined}>
      {ratio !== undefined && <span className="storage-usage-fill" style={{width: (ratio * 100) + "%"}}/>}
    </div>
    {(!known || warning) && <small className="storage-usage-message" role={!known ? "status" : undefined}>{description}</small>}
  </div>;
}

function UsageCard({ scope, enabled }: { scope: string; enabled: boolean }) {
  const [result, setResult] = useState<Usage | null | undefined>(undefined);
  const title = useId();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void requestUsage(scope).then(value => {
      if (active) setResult(value);
    });
    return () => { active = false; };
  }, [scope, enabled]);
  const visible = enabled ? result : null;
  const loading = enabled && result === undefined;
  return <section className="shared-storage-usage" aria-labelledby={title}>
    <h2 id={title}>データ使用状況</h2>
    <Gauge label="店舗データ" icon={Database} bytes={visible?.databaseBytes ?? null} benchmark={databaseBenchmark} loading={loading}/>
    <Gauge label="画像データ" icon={ImageIcon} bytes={visible?.imageBytes ?? null} benchmark={imageBenchmark} loading={loading}/>
    <small>所有するすべての共有店舗を合計した使用量の目安です。保存や会計を制限するものではありません。</small>
  </section>;
}

export function SharedStorageUsage({ preview = false }: { preview?: boolean }) {
  const { account, offline, error } = useShared();
  const online = useSyncExternalStore(subscribeOnline, isOnline, serverOnline);
  if (!account?.owner) return null;
  const owned = account.stores.filter(store => store.role === "owner").map(store => store.id).sort();
  if (!owned.length) return null;
  const scope = JSON.stringify(owned);
  const enabled = account.accountStorageUsage === true && online && !offline && !error && !preview;
  // Remount on capability/connectivity/scope changes so stale estimates cannot
  // be shown during an offline or unsupported state.
  return <UsageCard key={scope + ":" + enabled} scope={scope} enabled={enabled}/>;
}
