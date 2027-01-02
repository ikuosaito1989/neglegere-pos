import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import { Logo } from "./logo";
import { useEffect,useRef, useState, useSyncExternalStore } from "react";
import {
  Download,
  Share,
  SquarePlus,
  X,
  Smartphone,
  EllipsisVertical,
  Check,
} from "lucide-react";

declare global {
  interface Window {
    posInstallPrompt?: Event & { prompt(): Promise<unknown> };
    posInstalled?: boolean;
  }
}

const change = "posinstallpromptchange";
function subscribe(update: () => void) {
  window.addEventListener(change, update);
  return () => window.removeEventListener(change, update);
}

function platform() {
  if (
    window.posInstalled ||
    matchMedia("(display-mode: standalone)").matches ||
    document.documentElement.hasAttribute("data-ios-standalone")
  )
    return null;
  if (/Android/i.test(navigator.userAgent)) return "Android";
  if (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
    return "iPhone";
  return null;
}

export function InstallGuide({inert=false}:{inert?:boolean}={}) {
  const device = useSyncExternalStore(subscribe, platform, () => null);
  const prompt = useSyncExternalStore(
    subscribe,
    () => window.posInstallPrompt,
    () => undefined,
  );
  const [manual, showManual] = useState(false);
  const [hidden, hide] = useState(()=>{if(typeof window==="undefined")return true;try{return Number(localStorage.getItem("pos.install-guide-dismissed-until")??0)>Date.now();}catch{return false;}});
  const [force, setForce]=useState(false);
  useEffect(()=>{
    const show=()=>{hide(false);setForce(true);};
    window.addEventListener("pos:show-install-guide",show);
    return()=>window.removeEventListener("pos:show-install-guide",show);
  },[]);
  useEffect(()=>{if(force&&device&&dialog.current&&!dialog.current.open){dialog.current.showModal();queueMicrotask(()=>setForce(false));}},[force,device,hidden]);
  const [selected, select] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  if (!device || hidden) return null;
  const android = (selected ?? device) === "Android";

  async function install() {
    if (!prompt) {
      select("Android");
      if (!dialog.current?.open) dialog.current?.showModal();
      showManual(true);
      return;
    }
    showManual(false);
    delete window.posInstallPrompt;
    window.dispatchEvent(new Event(change));
    try {
      await prompt.prompt();
      dialog.current?.close();
    } catch {
      select("Android");
      if (!dialog.current?.open) dialog.current?.showModal();
      showManual(true);
    }
  }

  return (
    <aside inert={inert} className="install-guide">
      <div className="install-banner">
        <Smartphone size={21} />
        <strong>ホーム画面からアプリのように使う</strong>
        <button
          className="install-action"
          onClick={device === "Android" ? install : () => dialog.current?.showModal()}
        >
          {device === "Android" ? "インストール" : "追加方法を見る"}
        </button>
        <button aria-label="追加案内を閉じる" onClick={() => {try{localStorage.setItem("pos.install-guide-dismissed-until",String(Date.now()+7*86400000));}catch{/* storage unavailable */}hide(true);}}>
          <X size={17} />
        </button>
      </div>
      <dialog data-sheet-panel
        ref={dialog}
        aria-labelledby="install-title"
        onClose={() => showManual(false)}
        onCancel={event=>{event.preventDefault();dismissBottomSheet(dialog.current,()=>dialog.current?.close());}}
      >
        <BottomSheetGrip/>
        <button type="button" data-sheet-dismiss
          className="install-close"
          aria-label="閉じる"
          onClick={() => dismissBottomSheet(dialog.current,()=>dialog.current?.close())}
        >
          <X size={18} />
        </button>
        <div className="flex items-center gap-3">
          <Logo width={68} height={46} alt="ぽす" />
          <h2 id="install-title">
            ホーム画面に追加して
            <br />
            「ぽす」をもっと快適に
          </h2>
        </div>
        <p className="mt-3">
          ホーム画面からすぐ起動。ブラウザのバーが消え、画面を広く使えます。
          {!android && " iPhoneでは印刷用PDFを共有できます。"}
        </p>
        <div className="install-platforms">
          {["iPhone", "Android"].map((os) => (
            <button
              key={os}
              aria-pressed={(selected ?? device) === os}
              onClick={() => select(os)}
            >
              {os === "iPhone" ? "iPhone (Safari)" : "Android (Chrome)"}
            </button>
          ))}
        </div>
        <ol>
          <li>
            ① {android ? "メニューを開く" : "共有をタップ"}
            {android ? <EllipsisVertical /> : <Share />}
          </li>
          <li>
            ② ホーム画面に追加を選択
            <SquarePlus />
          </li>
          <li>
            ③ {android ? "インストールを選択" : "追加をタップ"}
            <Check />
          </li>
        </ol>
        {android && device === "Android" && (
          <button
            className="install-action flex items-center justify-center gap-2"
            onClick={install}
          >
            <Download size={20} aria-hidden="true" />
            アプリをインストール
          </button>
        )}
        {android && manual && !prompt && (
          <p role="status" className="mt-3 text-sm">
            直接インストールできない場合は、Chromeの右上の「︙」から「ホーム画面に追加」を選んでください。
          </p>
        )}
        <button
          className="install-later"
          onClick={() => dismissBottomSheet(dialog.current,()=>dialog.current?.close())}
        >
          あとで
        </button>
      </dialog>
    </aside>
  );
}
