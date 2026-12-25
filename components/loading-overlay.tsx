import { LoaderCircle } from "lucide-react";
import { Logo } from "./logo";

export function LoadingOverlay({
  label,
  visible = true,
}: {
  label: string;
  visible?: boolean;
}) {
  return (
    <div role="status" className="loading-overlay" data-loading={visible ? "" : undefined}>
      <div className="loading-card">
        <LoaderCircle aria-hidden="true" className="size-8 motion-safe:animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}


export function InitialSyncOverlay({ progress }: { progress: { loaded: number; total: number } | null }) {
  const percentage = progress ? progress.total === 0 ? 100 : Math.min(100, progress.loaded / progress.total * 100) : 0;
  const count = progress ? `${progress.loaded.toLocaleString("ja-JP")} / ${progress.total.toLocaleString("ja-JP")} 件` : "";
  return (
    <div role="status" aria-live="polite" className="initial-sync-overlay">
      <div className="initial-sync-content">
        <Logo width={188} height={148} alt="" />
        <p className="initial-sync-title">店舗データを同期中</p>
        <div className="initial-sync-progress">
          <div
            role="progressbar"
            aria-label="店舗データの取得進捗"
            aria-valuemin={0}
            aria-valuemax={progress ? Math.max(1, progress.total) : 100}
            aria-valuenow={progress ? progress.loaded : undefined}
            aria-valuetext={count || "件数を確認中"}
            className="initial-sync-track"
            data-indeterminate={progress === null ? "" : undefined}
          >
            <span className="initial-sync-fill" style={progress ? { width: `${percentage}%` } : undefined} />
          </div>
          <p className="initial-sync-count">{count || "件数を確認中…"}</p>
        </div>
        <p className="initial-sync-help">完了するまでお待ちください</p>
      </div>
    </div>
  );
}
