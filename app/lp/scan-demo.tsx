"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  RotateCcw,
  ChevronLeft,
  ShoppingCart,
} from "lucide-react";
import Image from "next/image";
import { scanArea } from "../../lib/scan";
import { prepareAudio, playSound } from "../../lib/scan-audio";

type DemoProduct={id:string;name:string;price:number;image?:string};
type DemoLine=DemoProduct&{quantity:number};
const sampleProducts:DemoProduct[]=[
  {id:"tote",name:"ミニトート",price:900,image:"/lp/camera-v3.webp"},
  {id:"cookie",name:"焼き菓子",price:300,image:"/lp/cookie-cutout-v3.webp"}
];
const realTrialProduct:DemoProduct={id:"trial",name:"読み取った商品（体験用）",price:300};
const DEMO_LIMIT=50;
function addDemoLine(lines:DemoLine[],product:DemoProduct){
  if(lines.reduce((n,line)=>n+line.quantity,0)>=DEMO_LIMIT)return lines;
  const existing=lines.find(l=>l.id===product.id);
  return existing?lines.map(l=>l.id===product.id?{...l,quantity:l.quantity+1}:l):[...lines,{...product,quantity:1}];
}
const demoYen=(n:number)=>"¥"+n.toLocaleString("ja-JP");

type Stage = "idle" | "starting" | "scanning" | "success" | "error";
type Session = {
  stream?: MediaStream;
  worker?: Worker;
  audio: AudioContext | null;
  timer?: number;
  deadline?: number;
  cleanup?: () => void;
  scroll: number;
  historyKey: string;
};

const stopTracks = (stream?: MediaStream) =>
  stream?.getTracks().forEach((track) => track.stop());

export function ScanDemo() {
  const [stage, setStage] = useState<Stage>("idle");
  const [result, setResult] = useState("");
  const [notice, setNotice] = useState("");
  const [cart,setCart]=useState<DemoLine[]>([]);
  const [complete,setComplete]=useState(false);
  const count=cart.reduce((n,l)=>n+l.quantity,0);
  const total=cart.reduce((n,l)=>n+l.quantity*l.price,0);
  const preview = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const current = useRef<Session | null>(null);
  const active = stage === "starting" || stage === "scanning";

  const release = useCallback((beep = false, navigate = true) => {
    const session = current.current;
    current.current = null;
    if (!session) return;
    clearTimeout(session.timer);
    clearTimeout(session.deadline);
    session.cleanup?.();
    session.worker?.terminate();
    stopTracks(session.stream);
    const el = video.current;
    if (el) {
      el.pause();
      el.srcObject = null;
      el.removeAttribute("data-camera-ready");
    }
    if (preview.current?.open) preview.current.close();
    if (navigate) {
      window.scrollTo({ top: session.scroll, behavior: "instant" });
      if (history.state?.lpScanDemo === session.historyKey) {
        setClosing(true);
        history.back();
      }
    }
    const audio = session.audio;
    if (audio && audio.state !== "closed") {
      if (beep) {
        try {
          playSound(audio, { enabled: true, volume: 50, tone: "ピッ" });
        } catch {
          // The visual result remains available even without sound.
        }
        window.setTimeout(() => void audio.close().catch(() => {}), 350);
      } else {
        void audio.close().catch(() => {});
      }
    }
  }, []);

  const stop = useCallback(
    (message = "") => {
      if (!current.current) return;
      release();
      setStage("idle");
      setNotice(message);
    },
    [release],
  );

  useEffect(() => {
    const visibility = () => {
      if (document.hidden) stop("画面を離れたためカメラを停止しました。");
    };
    const pageHide = () => { release(false, false); setStage("idle"); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop();
    };
    const back = () => {
      setClosing(false);
      if (current.current && history.state?.lpScanDemo !== current.current.historyKey) stop();
    };
    window.addEventListener("popstate", back);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pageHide);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("popstate", back);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pageHide);
      document.removeEventListener("keydown", escape);
      release(false, false);
    };
  }, [release, stop]);

  function start() {
    if (current.current || closing || count>=DEMO_LIMIT || complete) return;
    // Request permission directly from the click, before React state changes
    // or awaiting anything. Nothing is captured until the user chooses this.
    let request: Promise<MediaStream>;
    try {
      request = navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
    } catch (error) {
      request = Promise.reject(error);
    }
    const session: Session = { audio: prepareAudio(null), scroll: window.scrollY, historyKey: crypto.randomUUID() };
    current.current = session;
    setResult("");
    setNotice("");
    setStage("starting");
    history.pushState({ ...history.state, lpScanDemo: session.historyKey }, "", location.href);
    try { preview.current?.showModal(); } catch { /* fail safely when the view cannot open */ }
    const valid = () => current.current === session;
    const fail = (message: string) => {
      if (!valid()) return;
      release();
      setStage("error");
      setNotice(message);
    };
    session.deadline = window.setTimeout(() => {
      if (valid())
        stop(
          "時間が経過したためカメラを停止しました。もう一度お試しください。",
        );
    }, 45000);

    void request
      .then(async (stream) => {
        // The permission prompt may resolve after cancel/scroll/route changes.
        if (!valid()) {
          stopTracks(stream);
          return;
        }
        session.stream = stream;
        const el = video.current,
          container = preview.current;
        if (!el || !container?.open || !guide.current) {
          fail("カメラ画面を表示できません。もう一度お試しください。");
          return;
        }
        const track = stream.getVideoTracks()[0];
        if (!track) {
          fail("カメラを利用できません。端末の設定をご確認ください。");
          return;
        }
        const ended = () =>
          fail("カメラが停止しました。もう一度お試しください。");
        track.addEventListener("ended", ended);
        // Reuse the POS decoder and the same explicit WebKit-friendly video
        // sizing and crop mapping; this demo never imports the POS store or DB.
        const fitVideo = () => {
          if (
            !valid() ||
            !el.videoWidth ||
            !el.videoHeight ||
            !container.clientWidth ||
            !container.clientHeight
          )
            return;
          const scale = Math.max(
            container.clientWidth / el.videoWidth,
            container.clientHeight / el.videoHeight,
          );
          const width = Math.ceil(el.videoWidth * scale) + "px";
          const height = Math.ceil(el.videoHeight * scale) + "px";
          if (el.style.width !== width) el.style.width = width;
          if (el.style.height !== height) el.style.height = height;
        };
        const resize = new ResizeObserver(fitVideo);
        resize.observe(container);
        el.addEventListener("resize", fitVideo);
        session.cleanup = () => {
          resize.disconnect();
          el.removeEventListener("resize", fitVideo);
          track.removeEventListener("ended", ended);
        };
        try {
          const caps = track.getCapabilities?.() as
            (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
          if (caps?.focusMode?.includes("continuous"))
            void track
              .applyConstraints({
                advanced: [
                  { focusMode: "continuous" } as MediaTrackConstraintSet,
                ],
              })
              .catch(() => {});
        } catch {
          // Autofocus is optional on WebKit and older devices.
        }
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw Error();
        const worker = new Worker("/reader.js");
        session.worker = worker;
        const retry = () => {
          session.timer = window.setTimeout(frame, 45);
        };
        function frame() {
          if (!valid()) return;
          const target = guide.current;
          if (
            !target ||
            !el ||
            !ctx ||
            document.hidden ||
            el.readyState < 2 ||
            !el.videoWidth ||
            !el.videoHeight
          ) {
            retry();
            return;
          }
          fitVideo();
          el.setAttribute("data-camera-ready", "");
          const area = scanArea(
            el.getBoundingClientRect(),
            target.getBoundingClientRect(),
            el.videoWidth,
            el.videoHeight,
          );
          if (
            !Number.isFinite(area.width) ||
            !Number.isFinite(area.height) ||
            area.width < 1 ||
            area.height < 1
          ) {
            retry();
            return;
          }
          const scale = Math.min(1, 960 / Math.max(area.width, area.height));
          canvas.width = Math.max(1, Math.round(area.width * scale));
          canvas.height = Math.max(1, Math.round(area.height * scale));
          try {
            ctx.drawImage(
              el,
              area.x,
              area.y,
              area.width,
              area.height,
              0,
              0,
              canvas.width,
              canvas.height,
            );
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            // Pixel data stays in the local Web Worker, never sent to a server.
            worker.postMessage(img, [img.data.buffer]);
          } catch {
            fail("読み取りに失敗しました。もう一度お試しください。");
          }
        }
        worker.onerror = () =>
          fail(
            "読み取りの準備ができませんでした。通信状況を確認して再度お試しください。",
          );
        worker.onmessage = ({ data }) => {
          if (!valid()) return;
          if (data.error) {
            fail("読み取りの準備ができませんでした。もう一度お試しください。");
            return;
          }
          if (typeof data.code === "string" && data.code.length > 0) {
            // Render detected text as text only. No lookups, navigation, logging,
            // persistence, analytics, or data transmission from the scanner.
            setResult(
              data.code.length > 300
                ? data.code.slice(0, 300) + "…"
                : data.code,
            );
            setCart(lines=>addDemoLine(lines,data.code==="P974ACBDCA24ADEF2"?sampleProducts[0]:realTrialProduct));
            release(true);
            setStage("success");
            return;
          }
          retry();
        };
        el.srcObject = stream;
        await el.play();
        if (!valid()) return;
        setStage("scanning");
        frame();
      })
      .catch((error: unknown) => {
        const denied =
          error instanceof DOMException && error.name === "NotAllowedError";
        fail(
          denied
            ? "カメラの使用が許可されていません。ブラウザや端末の設定をご確認ください。"
            : "カメラを起動できませんでした。もう一度お試しください。",
        );
      });
  }

  function sample(){
    if(active||closing||complete||count>=DEMO_LIMIT||current.current)return;
    const audio=prepareAudio(null);
    if(audio){try{playSound(audio,{enabled:true,volume:50,tone:"ピッ"});}catch{/* visual-only */}setTimeout(()=>void audio.close().catch(()=>undefined),350);}
    setResult("");
    setNotice("");
    setCart(lines=>addDemoLine(lines,sampleProducts[lines.reduce((n,l)=>n+l.quantity,0)%sampleProducts.length]));
    setStage("success");
  }
  function reset(){
    if(active||closing||current.current)return;
    setCart([]);setResult("");setNotice("");setComplete(false);setStage("idle");
  }
  return (
    <section className="lp-scan-demo" aria-labelledby="lp-scan-demo-title">
      <div className="lp-scan-copy">
        <p className="lp-kicker">TRY IT YOURSELF</p>
        <h3 id="lp-scan-demo-title">スマホで、ピッ。</h3>
        <p className="lp-scan-lead">スキャンして、会計まで体験。</p>
        <p>お手元のお菓子やペットボトルのバーコード・QRでも、カメラなしのサンプルでも。</p>
        <p className="lp-scan-privacy">登録・ログイン不要。読み取り結果は保存・送信しません。</p>
        <ol className="lp-scan-stages">
          {["読み取り","カート","会計"].map((label,i)=><li key={label} data-stage-active={i===(complete?2:count?1:0)}>{i+1} {label}</li>)}
        </ol>
      </div>
      <div className="lp-scan-experience">
        {!count&&<div className="lp-scan-preview">
          <Image className="lp-scan-example-image" src="/lp/camera-v3.webp" alt="ミニトートの値札QRをカメラの枠に合わせた読み取り例" width={780} height={1688} unoptimized loading="lazy"/>
          <span className="lp-scan-example-label">読み取り例</span>
        </div>}
        {!count&&<>
          <button type="button" className="lp-scan-button" disabled={active||closing} onClick={start}><Camera size={22} aria-hidden="true"/>カメラで試す</button>
          <button type="button" className="lp-scan-button lp-scan-stop" disabled={active||closing} onClick={sample}>サンプルで試す（カメラ不要）</button>
        </>}
        <dialog className={"lp-scan-camera" + (active ? " scanner active" : "")} data-full={active}
          aria-label="スキャン体験" ref={preview} onCancel={(event) => { event.preventDefault(); stop(); }}>
          <video ref={video} muted playsInline hidden={!active} aria-label="スキャン体験のカメラ映像" />
          <div className="target" ref={guide} aria-hidden="true"><span className="aim checkoutAim" /></div>
          <div className="scanTop">
            <h2><button type="button" aria-label="カメラを停止" onClick={() => stop()}><ChevronLeft size={24} aria-hidden="true" /></button>スキャン体験</h2>
          </div>
          <div className="scanFoot">
            <p className="scanNotice" aria-live="polite">{stage === "starting" ? "カメラを準備しています…" : "コードを枠内に合わせてください"}</p>
          </div>
        </dialog>
        {stage === "success" && !complete && (
          <div className="lp-scan-result" role="status" aria-live="polite">
            <strong><CheckCircle2 size={23} aria-hidden="true"/> {result?"ピッ！読み取り成功！":"ピッ！サンプルを追加"}</strong>
            {result&&<><span>読み取ったコード</span><bdi>{result}</bdi></>}
            <small>体験用の結果です。商品や売上には保存されません。</small>
          </div>
        )}
        {complete&&<p className="lp-scan-result" role="status"><strong><CheckCircle2 size={23} aria-hidden="true"/>体験会計が完了しました！</strong>実際の支払い・売上登録は行っていません。</p>}
        <div className="lp-trial-cart" aria-label="体験カート">
          <div className="lp-trial-cart-heading"><strong><ShoppingCart size={20} aria-hidden="true"/>体験カート</strong><b>{count}点</b></div>
          {cart.length?cart.map(line=><div key={line.id} className="lp-trial-line">
            {line.image?<Image src={line.image} width={64} height={64} alt="" unoptimized className={line.id==="tote"?"lp-trial-image-tote":""}/>:<div className="lp-trial-image-placeholder"><ShoppingCart size={24}/></div>}
            <div><b>{line.name}</b><small>サンプル商品 × {line.quantity}</small></div>
            <strong>{demoYen(line.price*line.quantity)}</strong>
          </div>):<p className="lp-trial-empty">商品を読み取るとここに追加されます</p>}
          <div className="lp-trial-total"><b>合計金額</b><strong>{demoYen(total)}</strong></div>
        </div>
        {cart.length>0&&!complete&&<>
          <button type="button" className="lp-scan-button" disabled={active||closing||count>=DEMO_LIMIT} onClick={start}><Camera size={21} aria-hidden="true"/>もう1点読み取る</button>
          <button type="button" className="lp-scan-button lp-scan-stop" disabled={active||closing||count>=DEMO_LIMIT} onClick={sample}>サンプルを追加（カメラ不要）</button>
          <button type="button" className="lp-scan-button lp-scan-stop" disabled={active||closing} onClick={()=>setComplete(true)}>体験会計を完了する</button>
        </>}
        {cart.length>0&&<button type="button" className="lp-scan-reset" disabled={active||closing} onClick={reset}><RotateCcw size={18} aria-hidden="true"/>リセットしてもう一度</button>}
        <small className="lp-scan-footnote">※ 表示される商品と価格は体験用です。実際の商品情報とは異なります。</small>
        {notice && (
          <p
            className="lp-scan-notice"
            role={stage === "error" ? "alert" : "status"}
          >
            {notice}
          </p>
        )}
      </div>
    </section>
  );
}
