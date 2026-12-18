import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, QrCode, Maximize, Minimize } from "lucide-react";
import { lookup, type Product } from "../lib/db";
import { notify, fail, usePOS } from "../lib/store";
import { Button } from "./button";
export function Scanner({
  add,
  paused,
  total,
  checkout,
}: {
  paused: boolean;
  total: string;
  checkout?: () => void;
  add: (p: Product) => boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [full, expand] = useState(false);
  const { cart, message } = usePOS();
  function collapse() {
    expand(false);
    if (document.fullscreenElement === panel.current && panel.current)
      void document.exitFullscreen().catch(() => {});
  }
  async function enlarge() {
    expand(true);
    // Keep the viewport layout when embedded browsers or iPhones reject fullscreen.
    try {
      await panel.current?.requestFullscreen?.();
    } catch {
      return;
    }
  }
  useEffect(() => {
    const sync = () => {
      if (document.fullscreenElement !== panel.current) expand(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") collapse();
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const suspended = useRef(paused);
  useEffect(() => {
    suspended.current = paused;
  }, [paused]);
  const video = useRef<HTMLVideoElement>(null),
    audio = useRef<AudioContext | null>(null);
  const [active, set] = useState(false),
    [flash, blink] = useState(false),
    [timing, measure] = useState("");
  useEffect(() => {
    if (!active) return;
    let closed = false,
      stream: MediaStream | undefined,
      worker: Worker | undefined,
      timer = 0,
      pulse = 0,
      last = "",
      absent = 0,
      start = performance.now(),
      camera = 0,
      captured = 0;
    const v = video.current!,
      canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    function error() {
      if (!closed) {
        notify("カメラ権限またはオフライン準備を確認してください");
        collapse();
        set(false);
      }
    }
    function frame() {
      if (closed) return;
      if (suspended.current || document.hidden || v.readyState < 2) {
        timer = window.setTimeout(frame, 45);
        return;
      }
      captured = performance.now();
      const scale = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
      canvas.width = v.videoWidth * scale;
      canvas.height = v.videoHeight * scale;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      worker?.postMessage(img, [img.data.buffer]);
    }
    async function run() {
      worker = new Worker("/reader.js");
      worker.onerror = error;
      worker.onmessage = async ({ data }) => {
        if (closed) return;
        if (data.error) return error();
        const code = suspended.current ? null : data.code;
        if (!code) {
          if (!absent) absent = performance.now();
          if (performance.now() - absent > 650) last = "";
        } else {
          absent = 0;
          if (code !== last) {
            last = code;
            try {
              const p = await lookup(code);
              if (closed) return;
              if (suspended.current) {
                timer = window.setTimeout(frame, 100);
                return;
              }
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
      data-full={full}
      className={
        "scanner " + (active ? "active " : "") + (flash ? "flash" : "")
      }
    >
      <video ref={video} muted playsInline hidden={!active} />
      <div className="target">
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
          <Button className="stop expand" onClick={full ? collapse : enlarge}>
            {full ? <Minimize size={19} /> : <Maximize size={19} />}
            {full ? "カートを見る" : "全画面"}
          </Button>
          {full && <div className="scanHint">コードを枠に合わせてください</div>}
          {full && (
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
                    collapse();
                    checkout?.();
                  }}
                >
                  会計へ進む
                </Button>
              </div>
            </div>
          )}
          <Button
            className="stop"
            onClick={() => {
              collapse();
              set(false);
              blink(false);
            }}
          >
            <CameraOff size={19} />
            停止
          </Button>
          {!full && <small>{timing || "コードを枠に合わせてください"}</small>}
        </>
      ) : (
        <>
          <Button
            onClick={() => {
              if (window.AudioContext) {
                audio.current = new AudioContext();
                void audio.current.resume();
              }
              set(true);
              void enlarge();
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
