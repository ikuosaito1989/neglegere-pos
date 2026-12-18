import { ScanGate, scanArea } from "../lib/scan";
import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, QrCode, ShoppingCart } from "lucide-react";
import { lookup, type Product } from "../lib/db";
import { notify, fail, usePOS } from "../lib/store";
import { Button } from "./button";
export function Scanner({
  add,
  total,
  checkout,
}: {
  total: string;
  checkout?: () => void;
  add: (p: Product) => boolean;
}) {
  const [active, set] = useState(false),
    [flash, blink] = useState(false),
    [timing, measure] = useState("");
  const guide = useRef<HTMLDivElement>(null);
  const [locked, lock] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const { cart, message } = usePOS();
  function stopCamera() {
    lock(false);
    set(false);
    blink(false);
    if (document.fullscreenElement === panel.current && panel.current)
      void document.exitFullscreen().catch(() => {});
  }
  async function startCamera() {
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
  }, [active]);
  const video = useRef<HTMLVideoElement>(null),
    audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    if (!active) return;
    let closed = false,
      stream: MediaStream | undefined,
      worker: Worker | undefined,
      timer = 0,
      pulse = 0,
      start = performance.now(),
      camera = 0,
      captured = 0;
    const gate = new ScanGate();
    const v = video.current!,
      canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    function error() {
      if (!closed) {
        notify("カメラ権限またはオフライン準備を確認してください");
        stopCamera();
      }
    }
    function frame() {
      if (closed) return;
      if (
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
      canvas.width = Math.round(area.width * scale);
      canvas.height = Math.round(area.height * scale);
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
        const wasLocked = gate.locked;
        const code = gate.sample(data.code, captured);
        if (wasLocked !== gate.locked) lock(gate.locked);
        if (code) {
          try {
            const p = await lookup(code);
            if (closed) return;
            if (!p) notify("未登録のコードです");
            else if (add(p)) {
              blink(true);
              clearTimeout(pulse);
              pulse = window.setTimeout(() => blink(false), 320);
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
        timer = window.setTimeout(frame, 65);
      };
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
        audio: false,
      });
      if (closed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      v.srcObject = stream;
      await v.play();
      camera = Math.round(performance.now() - start);
      frame();
    }
    run().catch(error);
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(pulse);
      stream?.getTracks().forEach((t) => t.stop());
      worker?.terminate();
      v.srcObject = null;
      audio.current?.close();
      audio.current = null;
    };
  }, [active, add]);
  return (
    <div
      ref={panel}
      data-full={active}
      className={
        "scanner " + (active ? "active " : "") + (flash ? "flash" : "")
      }
    >
      <video
        data-timing={timing}
        ref={video}
        muted
        playsInline
        hidden={!active}
      />
      <div ref={guide} className="target">
        {active && <span className="aim" aria-hidden="true" />}
        <i />
        <i />
        <i />
        <i />
        {!active && (
          <div className="ticket">
            <QrCode size={66} strokeWidth={1.85} />
          </div>
        )}
      </div>
      {active ? (
        <>
          <Button className="stop expand" onClick={stopCamera}>
            <ShoppingCart size={19} />
            カートを見る
          </Button>
          <div className="scanHint">
            {locked
              ? "中央からコードを外してください"
              : "読みたいコードを中央に合わせてください"}
          </div>

          <div className="scanSummary">
            <div aria-live="polite">
              {message ||
                (cart.length
                  ? cart[0].p.name + " × " + cart[0].q
                  : "QRコード・JANコードに対応")}
            </div>
            <div className="between">
              <span>{cart.reduce((n, l) => n + l.q, 0)} 点</span>
              <strong>{total}</strong>
              <Button
                disabled={!checkout}
                onClick={() => {
                  stopCamera();
                  checkout?.();
                }}
              >
                会計へ進む
              </Button>
            </div>
          </div>
          <Button className="stop" onClick={stopCamera}>
            <CameraOff size={19} />
            停止
          </Button>
        </>
      ) : (
        <>
          <Button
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
