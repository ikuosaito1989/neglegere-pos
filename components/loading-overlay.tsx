import {useEffect,useState} from "react";
import {loadingDelay} from "../lib/loading";
import { Logo } from "./logo";
import { LoadingCancelButton } from "./loading-cancel-button";
import { initialSyncPresentation, type SharedSyncProgress } from "../lib/shared-sync-progress";

type LoadingProgress = { loaded: number; total: number };

export function LoadingOverlay({
  label,
  visible = true,
  progress,
  progressUnit = "件",
  initialSyncProgress,
  cancel,
  navigation=false,
  startup=false,
  startupInitial=false,
}: {
  label: string;
  visible?: boolean;
  // Generic operation progress remains an amount/page count.
  // Initial sync is separately presented as actual row-fetch percentage.
  progress?: LoadingProgress | null;
  progressUnit?: "件" | "ページ";
  initialSyncProgress?: SharedSyncProgress | null;
  cancel?: () => void;
  navigation?: boolean;
  startup?: boolean;
  startupInitial?: boolean;
}) {
  const initialSync = initialSyncProgress !== undefined;
  const canCancel = Boolean(cancel && visible && !initialSync);
  const presentation = initialSync ? initialSyncPresentation(initialSyncProgress) : undefined;
  const total = progress?.total;
  const loaded = progress && Math.min(progress.loaded, progress.total);
  const percentage = presentation ? presentation.percentage : progress
    ? progress.total === 0
      ? 100
      : Math.max(0, Math.min(100, progress.loaded / progress.total * 100))
    : undefined;
  const count = progress
    ? `${progress.loaded.toLocaleString("ja-JP")} / ${progress.total.toLocaleString("ja-JP")} ${progressUnit}`
    : null;
  const status = presentation?.text ?? count;
  const determinate = presentation ? presentation.percentage !== undefined : Boolean(progress);
  return (
    <div
      role="status"
      aria-live="polite"
      className={"loading-overlay"+(initialSync?" initial-sync-overlay":"")+(navigation?" navigation-preparation-overlay":"")}
      data-loading={visible ? "" : undefined}
      data-startup-loading={startup?"":undefined}
      data-startup-initial={startupInitial?"":undefined}
    >
      <div className="loading-content">
        <Logo width={188} height={148} alt="" immediate />
        <p className="loading-title">{label}</p>
        <div className="loading-progress">
          <div
            role="progressbar"
            aria-label={initialSync ? "店舗データの取得進捗" : "処理の進捗"}
            aria-valuemin={determinate ? 0 : undefined}
            aria-valuemax={determinate ? presentation ? 100 : Math.max(1, progress!.total) : undefined}
            aria-valuenow={determinate ? presentation ? presentation.percentage : total === 0 ? 1 : loaded ?? undefined : undefined}
            aria-valuetext={status ?? "処理中"}
            className="loading-track"
            data-indeterminate={determinate ? undefined : ""}
          >
            <span
              className="loading-fill"
              style={percentage === undefined ? undefined : { width: `${percentage}%` }}
            />
          </div>
          {status && <p className="loading-count">{status}</p>}
        </div>
        <p className="loading-help">完了するまでお待ちください</p>
      </div>
      {canCancel&&cancel&&<DelayedCancel key={label} onCancel={cancel}/>}
    </div>
  );
}

// Ordinary waits have no extra control. Only a sustained, explicitly
// cancellable read/export offers a way out, without shifting the logo.
function DelayedCancel({onCancel}:{onCancel:()=>void}){
  const [ready,setReady]=useState(false);
  useEffect(()=>{const id=setTimeout(()=>setReady(true),2000);return()=>clearTimeout(id);},[]);
  return ready?<LoadingCancelButton className="loading-overlay-cancel" onCancel={onCancel}/>:null;
}

// The caller can block controls immediately, but brief work does not show
// an overlay. Native dialog layers use exactly the same branded presentation.
export function DelayedLoadingOverlay(props:Parameters<typeof LoadingOverlay>[0]){
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>setVisible(true),loadingDelay);
    return()=>clearTimeout(timer);
  },[]);
  return visible?<LoadingOverlay {...props}/>:null;
}
