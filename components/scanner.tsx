import { ScanGate, scanArea } from "../lib/scan";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, X, QrCode, ShoppingCart } from "lucide-react";
import { lookup, type Product } from "../lib/db";
import { notify, fail, usePOS } from "../lib/store";
import { Button } from "./button";
import { ScanTools, ScanSheet, toggleLight, fromPhoto } from "./scan-tools";
export function Scanner({
  products,
  add,
  total,
  checkout,
}: {
  products: Product[];
  total: string;
  checkout?: () => void;
  add: (p: Product) => boolean;
}) {
  const [active, set] = useState(false),
    [box, mark] = useState<React.CSSProperties>(),
    [lit, light] = useState(false),
    [sheet, show] = useState<string | Product>(""),
    [timing, measure] = useState("");
  const guide = useRef<HTMLDivElement>(null);
  const [locked, lock] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const { cart, message } = usePOS();
  const retry = useRef(false);
  const paused = useRef(false);
  const version = useRef(0);
  const display = useCallback((detail: string | Product) => {
    version.current++;
    paused.current = !!detail;
    show(detail);
  }, []);
  async function readPhoto(file: File) {
    display("busy");
    const key = version.current;
    try {
      const code = await fromPhoto(file);
      const p = code ? await lookup(code) : undefined;
      if (version.current !== key) return;
      if (!p)
        return display(
          code
            ? "未登録の商品コードです"
            : "コードが1つだけ写った写真を選んでください",
        );
      display(p);
    } catch {
      if (version.current === key) display("写真を読み取れませんでした");
    }
  }
  const stopCamera = useCallback(() => {
    display("");
    retry.current = false;
    light(false);
    mark(undefined);
    lock(false);
    set(false);

    if (document.fullscreenElement === panel.current && panel.current)
      void document.exitFullscreen().catch(() => {});
  }, [display]);
  async function startCamera() {
    usePOS.setState({ message: "" });
    set(true);
    // Keep the viewport layout when embedded browsers or iPhones reject fullscreen.
    try {
      await panel.current?.requestFullscreen?.();
    } catch {
      return;
    }
  }
  useEffect(() => {
    if (!active) return;
    const sync = () => {
      if (!document.fullscreenElement) stopCamera();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopCamera();
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", escape);
    };
  }, [active, stopCamera]);
  const video = useRef<HTMLVideoElement>(null),
    audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    if (!active) return;
    let closed = false,
      stream: MediaStream | undefined,
      worker: Worker | undefined,
      timer = 0,
      lastHit = -Infinity,
      start = performance.now(),
      camera = 0,
      captured = 0;
    let gate = new ScanGate();
    const v = video.current!,
      canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    // Give WebKit a video layer with the actual cover dimensions on each stream.
    const container = panel.current!;
    function fitVideo() {
      if (!v.videoWidth || !v.videoHeight || closed) return;
      const scale = Math.max(
        container.clientWidth / v.videoWidth,
        container.clientHeight / v.videoHeight,
      );
      v.style.width = Math.ceil(v.videoWidth * scale) + "px";
      v.style.height = Math.ceil(v.videoHeight * scale) + "px";
    }
    const resize = new ResizeObserver(fitVideo);
    resize.observe(container);
    v.addEventListener("resize", fitVideo);
    function error() {
      if (!closed) {
        notify("カメラ権限またはオフライン準備を確認してください");
        stopCamera();
      }
    }
    function frame() {
      if (closed) return;
      if (
        paused.current ||
        document.hidden ||
        v.readyState < 2 ||
        !v.clientWidth ||
        !guide.current
      ) {
        timer = window.setTimeout(frame, 45);
        return;
      }
      captured = performance.now();
      const area = scanArea(
        v.getBoundingClientRect(),
        guide.current.getBoundingClientRect(),
        v.videoWidth,
        v.videoHeight,
      );
      const scale = Math.min(1, 960 / Math.max(area.width, area.height));
      const w = Math.round(area.width * scale);
      if (canvas.width !== w) canvas.width = w;
      const h = Math.round(area.height * scale);
      if (canvas.height !== h) canvas.height = h;
      ctx.drawImage(
        v,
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
      worker?.postMessage(img, [img.data.buffer]);
    }
    async function run() {
      worker = new Worker("/reader.js");
      worker.onerror = error;
      worker.onmessage = async ({ data }) => {
        if (closed) return;
        if (data.error) return error();
        if (paused.current) {
          timer = window.setTimeout(frame, 80);
          return;
        }
        if (data.box) {
          lastHit = captured;
          mark(data.box);
        } else if (captured - lastHit > 180) mark(undefined);
        if (retry.current) {
          gate = new ScanGate();
          retry.current = false;
          lock(false);
        }
        const wasLocked = gate.locked;
        const code = gate.sample(data.code, captured);
        if (wasLocked !== gate.locked) lock(gate.locked);
        if (code) {
          try {
            const p = await lookup(code);
            if (closed) return;
            if (paused.current) {
              timer = window.setTimeout(frame, 80);
              return;
            }
            if (!p) display("未登録の商品コードです");
            else {
              display(p);
              requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                  measure(
                    "起動 " +
                      camera +
                      " ms ・ 解析 " +
                      Math.round(data.ms) +
                      " ms ・ 表示 " +
                      Math.round(performance.now() - captured) +
                      " ms",
                  ),
                ),
              );
              const a = audio.current;
              if (a) {
                const osc = a.createOscillator(),
                  gain = a.createGain();
                gain.gain.value = 0.08;
                osc.frequency.value = 1100;
                osc.connect(gain).connect(a.destination);
                osc.start();
                osc.stop(a.currentTime + 0.09);
              }
            }
          } catch (e) {
            fail(e);
          }
        }
        timer = window.setTimeout(
          frame,
          Math.max(0, 33 - (performance.now() - captured)),
        );
      };
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      if (closed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      v.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities?.() as
        (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
      if (caps?.focusMode?.includes("continuous")) {
        void track
          .applyConstraints({
            advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
          })
          .catch(() => {});
      }
      await v.play();
      fitVideo();
      camera = Math.round(performance.now() - start);
      frame();
    }
    run().catch(error);
    return () => {
      closed = true;
      clearTimeout(timer);
      resize.disconnect();
      v.removeEventListener("resize", fitVideo);
      v.pause();

      stream?.getTracks().forEach((t) => t.stop());
      worker?.terminate();
      v.srcObject = null;
      audio.current?.close();
      audio.current = null;
    };
  }, [active, stopCamera, display]);
  return (
    <div
      ref={panel}
      data-full={active}
      className={"scanner " + (active ? "active " : "")}
    >
      <video
        key={active ? "live" : "idle"}
        data-timing={timing}
        ref={video}
        muted
        playsInline
        hidden={!active}
      />
      {active ? (
        <>
          <div ref={guide} className="target">
            <span className="searchFrame" data-found={!!box} />
            <span className={box ? "aim found" : "aim"} style={box} />
          </div>
          <div className="scanTop">
            <button aria-label="停止" onClick={stopCamera}>
              <X size={28} strokeWidth={1.6} />
            </button>
            スキャン
          </div>
          <ScanTools
            lit={lit}
            onFile={readPhoto}
            onLight={async () => {
              try {
                await toggleLight(video.current!, !lit);
                light(!lit);
              } catch {
                notify("この端末ではライトを使用できません");
              }
            }}
          />
          <div className="scanFoot">
            {(message || locked) && (
              <div className="scanNotice" aria-live="polite">
                {message || "次の商品を枠に合わせてください"}
              </div>
            )}
            {locked && !sheet && (
              <button
                className="retryScan"
                onClick={() => {
                  retry.current = true;
                }}
              >
                同じ商品を再スキャン
              </button>
            )}
            {cart.length > 0 ? (
              <div className="scanCart">
                <button aria-label="カートを見る" onClick={stopCamera}>
                  <ShoppingCart size={18} />
                  <span>{cart.reduce((n, l) => n + l.q, 0)} 点</span>
                  <strong>{total}</strong>
                </button>
                <button
                  disabled={!checkout}
                  onClick={() => {
                    stopCamera();
                    checkout?.();
                  }}
                >
                  会計へ進む
                </button>
              </div>
            ) : (
              <button className="showCode" onClick={() => display("products")}>
                <QrCode size={22} />
                バーコードを表示する
              </button>
            )}
          </div>
          {sheet && (
            <ScanSheet
              detail={sheet}
              confirm={(p) => {
                if (!paused.current) return;
                display("");
                add(p);
              }}
              products={products}
              close={() => display("")}
            />
          )}
        </>
      ) : (
        <>
          <div className="scanIllustration" aria-hidden="true">
            <div>
              <svg viewBox="0 0 80 60" fill="currentColor">
                <path d="M0 0h2v60H0zm5 0h4v60H5zm7 0h2v60h-2zm5 0h5v60h-5zm8 0h2v60h-2zm5 0h6v60h-6zm9 0h3v60h-3zm6 0h2v60h-2zm5 0h6v60h-6zm9 0h2v60h-2zm5 0h4v60h-4zm7 0h2v60h-2zm5 0h4v60h-4z" />
              </svg>
              <span>JAN</span>
            </div>
            <div>
              <QrCode strokeWidth={1.35} />
              <span>QR</span>
            </div>
          </div>
          <h2>スキャンして会計</h2>
          <Button
            className="startScan"
            onClick={() => {
              if (window.AudioContext) {
                audio.current = new AudioContext();
                void audio.current.resume();
              }
              void startCamera();
            }}
          >
            <Camera size={21} />
            カメラを起動
          </Button>
          <p>QRコード・JANコードに対応</p>
        </>
      )}
    </div>
  );
}
