import { Logo } from "./logo";

type LoadingProgress = { loaded: number; total: number };

export function LoadingOverlay({
  label,
  visible = true,
  progress,
  progressUnit = "件",
  cancel,
}: {
  label: string;
  visible?: boolean;
  // undefined = an operation without known progress; null = collecting
  // snapshot size; a value means the real number of records received.
  progress?: LoadingProgress | null;
  progressUnit?: "件" | "ページ";
  cancel?: () => void;
}) {
  const initialSync = progress !== undefined && progressUnit === "件";
  const total = progress?.total;
  const loaded = progress && Math.min(progress.loaded, progress.total);
  const percentage = progress
    ? progress.total === 0
      ? 100
      : Math.max(0, Math.min(100, progress.loaded / progress.total * 100))
    : undefined;
  const count = progress
    ? `${progress.loaded.toLocaleString("ja-JP")} / ${progress.total.toLocaleString("ja-JP")} ${progressUnit}`
    : null;
  const status = count ?? (initialSync ? "件数を確認中…" : null);
  return (
    <div
      role="status"
      aria-live="polite"
      className={initialSync ? "loading-overlay initial-sync-overlay" : "loading-overlay"}
      data-loading={visible ? "" : undefined}
    >
      <div className="loading-content">
        <Logo width={188} height={148} alt="" />
        <p className="loading-title">{label}</p>
        <div className="loading-progress">
          <div
            role="progressbar"
            aria-label={initialSync ? "店舗データの取得進捗" : "処理の進捗"}
            aria-valuemin={progress ? 0 : undefined}
            aria-valuemax={progress ? Math.max(1, progress.total) : undefined}
            aria-valuenow={progress ? total === 0 ? 1 : loaded ?? undefined : undefined}
            aria-valuetext={count ?? (initialSync ? "件数を確認中" : "処理中")}
            className="loading-track"
            data-indeterminate={progress ? undefined : ""}
          >
            <span
              className="loading-fill"
              style={percentage === undefined ? undefined : { width: `${percentage}%` }}
            />
          </div>
          {status && <p className="loading-count">{status}</p>}
        </div>
        <p className="loading-help">完了するまでお待ちください</p>
        {cancel && <button type="button" onClick={cancel}>中止</button>}
      </div>
    </div>
  );
}
