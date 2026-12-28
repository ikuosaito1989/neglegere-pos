import { BackHeading } from "./back-heading";
import { ScanGate, scanArea } from "../lib/scan";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, QrCode, Barcode, ScanLine, ShoppingCart } from "lucide-react";
import { lookup, lookupProductNumber, type Product } from "../lib/db";
import { notify, fail, insufficientStock, usePOS } from "../lib/store";
import { Button } from "./button";
import { ScanTools, ScanSheet, toggleLight, readCodePhoto } from "./scan-tools";
import { useLiveQuery } from "dexie-react-hooks";
import { readSound, prepareAudio, playSound } from "../lib/scan-sound";
import { isRegistrationCodeText, isRegistrationBarcode, registrationBarcodeNotice, type ScannedCode } from "../lib/product-code";
import { currentRegistrationHandoff, productRegistrationScope, registrationHandoff, registeredScanCode, type ProductRegistrationHandoff } from "../lib/product-registration";
const cameraConstraints: MediaStreamConstraints = {
  video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  audio: false,
};
type CameraRequest = { promise: Promise<MediaStream>; cancelled: boolean; stream?: MediaStream };
function cancelRequest(request: CameraRequest) {
  if (request.cancelled) return;
  request.cancelled = true;
  request.stream?.getTracks().forEach(track => track.stop());
}
export function Scanner({
  add,
  total,
  checkout,
  onViewCart,
  editOutOfStock,
  onCreateProduct,
  onCapture,
  scanCode,
  disabled,
}: {
  total?: string;
  checkout?: () => void;
  onViewCart?: () => void;
  editOutOfStock?: (p: Product) => void;
  onCreateProduct?: (handoff: ProductRegistrationHandoff) => void;
  add?: (p: Product) => boolean | Promise<boolean>;
  onCapture?: (value: ScannedCode) => boolean;
  scanCode?: string | null;
  disabled?: boolean;
}) {
  const registration = !!onCapture;
  const [active, set] = useState(false),
    [box, mark] = useState<React.CSSProperties>(),
    [lit, light] = useState(false),
    [sheet, show] = useState<string | Product>(""),
    [timing, measure] = useState("");
  const [unregistered, setUnregistered] = useState<ProductRegistrationHandoff>();
  const openingRegistration = useRef(false);
  const video = useRef<HTMLVideoElement>(null),
    audio = useRef<AudioContext | null>(null);
  const sound = useLiveQuery(readSound);
  const latestSound = useRef(sound);
  useEffect(() => {
    latestSound.current = sound;
  }, [sound]);
  const guide = useRef<HTMLDivElement>(null);
  const [locked, lock] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const { cart, message } = usePOS();
  const units = cart.reduce((n, l) => n + l.q, 0);
  const retry = useRef(false);
  const registrationDone = useRef(false);
  const cameraRequest = useRef<CameraRequest | null>(null);
  useEffect(() => () => {
    const request = cameraRequest.current;
    cameraRequest.current = null;
    if (request) cancelRequest(request);
  }, []);
  const paused = useRef(false);
  const [number, setNumber] = useState("");
  const [numberFocused, setNumberFocused] = useState(false);
  const [numberBusy, setNumberBusy] = useState(false);
  const numberEntry = useRef(false);
  const numberEpoch = useRef(0);
  const numberInput = useRef<HTMLInputElement>(null);
  const numberPending = useRef(false);
  const activeRef = useRef(false);
  useEffect(() => {
    if (!active || registration) return;
    const vv = window.visualViewport;
    const resize = () => {
      panel.current?.style.setProperty("--scan-entry-height", (vv?.height ?? innerHeight) + "px");
      panel.current?.style.setProperty("--scan-entry-top", (vv?.offsetTop ?? 0) + "px");
    };
    resize();
    vv?.addEventListener("resize", resize);
    vv?.addEventListener("scroll", resize);
    return () => { vv?.removeEventListener("resize", resize); vv?.removeEventListener("scroll", resize); };
  }, [active, registration]);
  const display = useCallback((detail: string | Product) => {
    version.current++;
    paused.current = !!detail;
    setUnregistered(undefined);
    show(detail);
  }, []);
  const canEditStock = Boolean(editOutOfStock);
  const showProduct = useCallback((product: Product) => {
    const unavailable = insufficientStock(product);
    const canEdit = canEditStock && product.stock === 0;
    display(unavailable && !canEdit ? "" : product);
    if (unavailable && !canEdit) notify("在庫が不足しています");
    playSound(audio.current, latestSound.current, unavailable);
    return !unavailable;
  }, [display, canEditStock]);
  const showUnregistered = useCallback((handoff?: ProductRegistrationHandoff) => {
    display("未登録の商品コードです");
    playSound(audio.current, latestSound.current, true);
    if (!handoff) return;
    const shown = version.current;
    void registeredScanCode(handoff.value.code).then(exists => {
      if (!exists && shown === version.current && currentRegistrationHandoff(handoff))
        setUnregistered(handoff);
    }).catch(() => {});
  }, [display]);
  function changeNumber(value: string) {
    numberEpoch.current++;
    numberEntry.current = !!value || document.activeElement === numberInput.current;
    setNumber(value);
  }
  const focusNumber = () => { numberEpoch.current++; numberEntry.current = true; setNumberFocused(true); mark(undefined); };
  async function matchNumber(event: React.FormEvent) {
    event.preventDefault();
    if (registration || numberPending.current || sheet || !number.trim()) return;
    const scope = productRegistrationScope();
    const key = ++numberEpoch.current;
    numberPending.current = true;
    setNumberBusy(true);
    audio.current = prepareAudio(audio.current);
    try {
      const product = await lookupProductNumber(number);
      if (!activeRef.current || key !== numberEpoch.current || scope !== productRegistrationScope()) return;
      numberInput.current?.blur();
      numberEntry.current = false;
      setNumber("");
      setNumberFocused(false);
      if (product) showProduct(product);
      else {
        display("一致する商品番号がありません");
        playSound(audio.current, latestSound.current, true);
      }
    } catch (error) {
      if (activeRef.current && key === numberEpoch.current) fail(error);
    } finally {
      numberPending.current = false;
      setNumberBusy(false);
    }
  }
  const version = useRef(0);
  async function readPhoto(file: File) {
    if (registration) audio.current = prepareAudio(audio.current);
    display("busy");
    const key = version.current;
    const scope = productRegistrationScope();
    try {
      const result = await readCodePhoto(file);
      if (version.current !== key) return;
      if (onCapture) {
        if (!result || !isRegistrationBarcode(result)) {
          display("");
          notify(result ? registrationBarcodeNotice : "商品バーコードが1つだけ写った写真を選んでください");
          return;
        }
        captureRegistration(result);
        return;
      }
      const code = result?.code;
      const p = code ? await lookup(code) : undefined;
      if (version.current !== key) return;
      if (!p)
        return code
          ? showUnregistered(result ? registrationHandoff(result, scope) : undefined)
          : display("コードが1つだけ写った写真を選んでください");
      showProduct(p);
    } catch {
      if (version.current === key) {
        if (registration) { display(""); notify("写真を読み取れませんでした"); }
        else display("写真を読み取れませんでした");
      }
    }
  }
  const stopCamera = useCallback(() => {
    const request = cameraRequest.current;
    cameraRequest.current = null;
    if (request) cancelRequest(request);
    display("");
    activeRef.current = false;
    numberEpoch.current++;
    numberEntry.current = false;
    numberPending.current = false;
    setNumber("");
    setNumberFocused(false);
    setNumberBusy(false);
    retry.current = false;
    light(false);
    mark(undefined);
    lock(false);
    set(false);

    if (document.fullscreenElement === panel.current && panel.current)
      return document.exitFullscreen().catch(() => {});
  }, [display]);
  async function createUnregisteredProduct() {
    const handoff = unregistered;
    if (!handoff || !onCreateProduct || openingRegistration.current) return;
    openingRegistration.current = true;
    const shown = version.current;
    try {
      const exists = currentRegistrationHandoff(handoff) && await registeredScanCode(handoff.value.code);
      if (shown !== version.current) return;
      if (exists || !currentRegistrationHandoff(handoff)) {
        setUnregistered(undefined);
        notify("店舗の状態または商品登録を確認してください");
        return;
      }
      await stopCamera();
      if (currentRegistrationHandoff(handoff)) onCreateProduct(handoff);
    } catch (error) { fail(error); }
    finally { openingRegistration.current = false; }
  }
  const captureRegistration = useCallback((value: ScannedCode) => {
    if (registrationDone.current || !onCapture) return;
    registrationDone.current = true;
    // Keep the accepted tone alive after the camera effect tears down.
    if (onCapture(value)) {
      const successAudio = audio.current;
      audio.current = null;
      try {
        playSound(successAudio, latestSound.current);
      } catch (error) {
        console.warn(error);
      } finally {
        if (successAudio) window.setTimeout(() => {
          if (successAudio.state !== "closed") void successAudio.close().catch(console.warn);
        }, 500);
      }
    }
    void stopCamera();
  }, [onCapture, stopCamera]);
  const captureLatest = useRef(captureRegistration);
  useEffect(() => { captureLatest.current = captureRegistration; }, [captureRegistration]);
  function startCamera() {
    if (cameraRequest.current) return;
    // Safari/PWA needs the permission request in the user's click task.
    // Start before fullscreen, audio activation, React state or an effect.
    let promise: Promise<MediaStream>;
    try {
      promise = navigator.mediaDevices.getUserMedia(cameraConstraints);
    } catch (error) {
      promise = Promise.reject(error);
    }
    const request = { promise, cancelled: false } as CameraRequest;
    cameraRequest.current = request;
    // Handle late permission resolution even if the scanner has closed.
    void promise.then(stream => {
      request.stream = stream;
      if (request.cancelled) stream.getTracks().forEach(track => track.stop());
    }, () => {});
    registrationDone.current = false;
    usePOS.setState({ message: "" });
    audio.current = prepareAudio(audio.current);
    activeRef.current = true;
    set(true);
    // CSS owns the viewport on every platform; native fullscreen can consume
    // activation, dismiss a permission prompt, or change guide coordinates.

  }
  useEffect(() => {
    if (!active) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopCamera();
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
    };
  }, [active, stopCamera]);
  useEffect(() => {
    if (!active) return;
    const launch = cameraRequest.current;
    if (!launch) return;
    const request: CameraRequest = launch;
    let closed = false,
      stream: MediaStream | undefined,
      worker: Worker | undefined,
      timer = 0,
      lastHit = -Infinity,
      start = performance.now(),
      camera = 0,
      captured = 0;
    let gate = new ScanGate();
    let blockedSince: number | undefined;
    let restoreNeeded = false, recovering = false, ignoreBefore = 0;
    let restoreFrame = 0;
    const v = video.current!,
      canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    // Preserve the explicitly sized WebKit video layer used by the working
    // scanner. Keep the viewport center and intrinsic aspect ratio on resize.
    const container = panel.current!;
    function fitVideo() {
      if (!v.videoWidth || !v.videoHeight || !container.clientWidth || !container.clientHeight || closed) return;
      const scale = Math.max(container.clientWidth / v.videoWidth, container.clientHeight / v.videoHeight);
      const width = Math.ceil(v.videoWidth * scale) + "px";
      const height = Math.ceil(v.videoHeight * scale) + "px";
      if (v.style.width !== width) v.style.width = width;
      if (v.style.height !== height) v.style.height = height;
    }
    const resize = new ResizeObserver(fitVideo);
    resize.observe(container);
    v.addEventListener("resize", fitVideo);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", fitVideo);
    function markSuspended() {
      restoreNeeded = true;
      v.removeAttribute("data-camera-ready");
    }
    async function restoreCamera() {
      if (!restoreNeeded || recovering || closed || document.hidden || !stream) return;
      restoreNeeded = false;
      recovering = true;
      ignoreBefore = performance.now();
      try {
        // WebKit may keep the track alive but restore a stale, undersized video
        // layer. Reattach the existing stream; reacquire only an ended track.
        v.removeAttribute("data-camera-ready");
        v.pause();
        v.srcObject = null;
        if (!stream.getVideoTracks().some(track => track.readyState === "live")) {
          stream.getTracks().forEach(track => track.stop());
          const replacement = await navigator.mediaDevices.getUserMedia(cameraConstraints);
          if (closed || request.cancelled) {
            replacement.getTracks().forEach(track => track.stop());
            return;
          }
          request.stream = stream = replacement;
          light(false);
        }
        if (closed) return;
        v.style.removeProperty("width");
        v.style.removeProperty("height");
        v.srcObject = stream;
        await v.play();
        if (closed) return;
        fitVideo();
        cancelAnimationFrame(restoreFrame);
        restoreFrame = requestAnimationFrame(() => {
          if (!closed) fitVideo();
          restoreFrame = requestAnimationFrame(() => { if (!closed) fitVideo(); });
        });
      } catch (cause) {
        error("カメラを再開できませんでした。もう一度スキャンしてください", cause);
      } finally {
        recovering = false;
      }
    }
    function visibility() {
      if (document.hidden) markSuspended();
      else void restoreCamera();
    }
    function pageShow(event: PageTransitionEvent) {
      if (event.persisted) { markSuspended(); void restoreCamera(); }
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", markSuspended);
    window.addEventListener("pageshow", pageShow);
    function error(message: string, cause?: unknown) {
      if (!closed) {
        console.warn("Scanner startup/read failure", startupStage, cause);
        notify(message);
        stopCamera();
      }
    }
    const readerError = "コード読み取りの準備に失敗しました。通信状況を確認して再度お試しください";
    let startupStage: "reader" | "camera" | "playback" | "frame" = "reader";
    function frame() {
      if (closed) return;
      const ready =
        !recovering && !document.hidden &&
        v.readyState >= 2 &&
        v.videoWidth > 0 &&
        v.videoHeight > 0 &&
        v.clientWidth > 0 &&
        v.clientHeight > 0;
      if (ready) fitVideo();
      v.toggleAttribute("data-camera-ready", ready);
      if (
        paused.current || numberEntry.current || numberPending.current ||
        document.hidden || recovering ||
        !ready ||
        !guide.current
      ) {
        blockedSince = undefined;
        lock(false);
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
      if (!Number.isFinite(area.width) || !Number.isFinite(area.height) || area.width < 1 || area.height < 1) {
        timer = window.setTimeout(frame, 45);
        return;
      }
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
      worker.onerror = (event) => error(readerError, event);
      worker.onmessage = async ({ data }) => {
        if (closed) return;
        if (data.error) return error(readerError, data.error);
        if (paused.current || numberEntry.current || numberPending.current || recovering || document.hidden || captured < ignoreBefore) {
          blockedSince = undefined;
          lock(false);
          timer = window.setTimeout(frame, 80);
          return;
        }
        if (data.box) {
          lastHit = captured;
          mark(registration ? data.box : data.bounds ?? data.box);
        } else if (captured - lastHit > 180) mark(undefined);
        if (retry.current) {
          gate = new ScanGate();
          retry.current = false;
          blockedSince = undefined;
          lock(false);
        }
        const code = gate.sample(data.code, captured);
        // A held code is only an intentional-retry candidate after being
        // continuously read for two seconds. Blank frames never show the button.
        if (!registration && !code && typeof data.code === "string" && gate.locked) {
          blockedSince ??= captured;
          lock(captured - blockedSince >= 2000);
        } else {
          blockedSince = undefined;
          lock(false);
        }
        if (code) {
          if (registration) {
            const result = { code, format: data.format ?? "" };
            if (isRegistrationBarcode(result)) {
              captureLatest.current(result);
              return;
            }
            // The existing gate suppresses repeated notices for the same code
            // while the camera remains open for the next JAN.
            notify(registrationBarcodeNotice);
            timer = window.setTimeout(frame, Math.max(0, 33 - (performance.now() - captured)));
            return;
          }
          try {
            const lookupVersion = version.current;
            const lookupNumberEpoch = numberEpoch.current;
            const handoff = registrationHandoff({ code, format: data.format ?? "" });
            const p = await lookup(code);
            if (closed) return;
            if (paused.current || numberEntry.current || numberPending.current || lookupVersion !== version.current || lookupNumberEpoch !== numberEpoch.current) {
              timer = window.setTimeout(frame, 80);
              return;
            }
            if (!p) showUnregistered(handoff);
            else if (showProduct(p)) {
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
      startupStage = "camera";
      stream = await request.promise;
      if (closed || request.cancelled) return;
      v.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      // Focus adjustment is optional; some WebKit media tracks expose
      // getCapabilities but throw when it is queried.
      try {
        const caps = track.getCapabilities?.() as
          (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (caps?.focusMode?.includes("continuous")) {
          void track
            .applyConstraints({
              advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }
      } catch (cause) {
        console.warn("Scanner autofocus unavailable", cause);
      }
      startupStage = "playback";
      // Keep the live video visible for WebKit's inline playback policy.
      // Intrinsic dimensions only gate the decoder, never video visibility.
      await v.play();
      if (closed || request.cancelled) return;
      startupStage = "frame";
      fitVideo();
      camera = Math.round(performance.now() - start);
      frame();
    }
    run().catch((cause: unknown) => {
      const denied = cause instanceof DOMException && cause.name === "NotAllowedError";
      error(
        startupStage === "reader" || startupStage === "frame"
          ? readerError
          : startupStage === "playback"
            ? "カメラ映像を開始できませんでした。もう一度スキャンしてください"
            : denied
              ? document.documentElement.hasAttribute("data-ios-standalone")
                ? "カメラを使用できません。アプリを完全に閉じて開き直し、端末のカメラ使用許可を確認してください（データ削除不要）"
                : "カメラの使用が許可されていません。端末の設定を確認してください"
              : "カメラを起動できませんでした。もう一度スキャンしてください",
        cause,
      );
    });
    return () => {
      closed = true;
      clearTimeout(timer);
      resize.disconnect();
      v.removeEventListener("resize", fitVideo);
      vv?.removeEventListener("resize", fitVideo);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", markSuspended);
      window.removeEventListener("pageshow", pageShow);
      cancelAnimationFrame(restoreFrame);
      v.removeAttribute("data-camera-ready");
      v.pause();

      if (cameraRequest.current === request) cameraRequest.current = null;
      cancelRequest(request);
      worker?.terminate();
      v.srcObject = null;
      if (audio.current && audio.current.state !== "closed") void audio.current.close().catch(console.warn);
      audio.current = null;
    };
  }, [active, stopCamera, showUnregistered, showProduct, registration]);
  return (
    <div
      ref={panel}
      data-full={active}
      data-number-entry={numberFocused || undefined}
      className={"scanner " + (registration ? "registrationScanner " : "") + (active ? "active " : "")}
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
            {registration && <span className="searchFrame" data-found={!!box} />}
            <span className={"aim" + (registration ? "" : " checkoutAim") + (box ? " found" : "")} style={box} />
          </div>
          <div className="scanTop">
            <BackHeading slide={false} title={registration ? "商品バーコードをスキャン" : "スキャン"} onBack={stopCamera} />
          </div>
          {!numberFocused && <ScanTools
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
          />}
          <div className="scanFoot">
            {registration && <div className="scanNotice" aria-live="polite">{sheet && typeof sheet === "string" ? sheet === "busy" ? "写真を確認中…" : sheet : message || "商品バーコードを枠内に合わせてください"}</div>}
            {registration && <button type="button" className="retryScan" onClick={stopCamera}>キャンセル</button>}
            {!registration && !sheet && (
              <form className="scanNumber" onSubmit={matchNumber}>
                <label htmlFor="scan-product-number">商品番号</label>
                <input id="scan-product-number" ref={numberInput} value={number} disabled={numberBusy}
                  inputMode="numeric" pattern="[0-9０-９]*" autoComplete="off" maxLength={16}
                  placeholder="番号を入力" enterKeyHint="search"
                  onFocus={focusNumber}
                  onBlur={() => { numberEntry.current = !!number; setNumberFocused(false); }}
                  onChange={e => changeNumber(e.target.value.replace(/[^0-9０-９]/g,""))} />
                <button type="submit" disabled={!number.trim() || numberBusy}>照合</button>
              </form>
            )}
            {!registration && !numberFocused && message && (
              <div className="scanNotice" aria-live="polite">
                {message}
              </div>
            )}
            {!registration && !numberFocused && locked && !sheet && (
              <button
                type="button"
                className="retryScan"
                onClick={() => {
                  retry.current = true;
                }}
              >
                同じ商品を再スキャン
              </button>
            )}
            {!registration && !numberFocused && cart.length > 0 ? (
              <div className="scanCart">
                <button
                  type="button"
                  className="scanCart-view"
                  aria-label="カートを見る"
                  onClick={async () => {
                    await stopCamera();
                    if (onViewCart) requestAnimationFrame(onViewCart);
                  }}
                >
                  <span className="scanCart-summary">
                    <ShoppingCart size={18} aria-hidden="true" />
                    <span className="quantity" key={units}>{units} 点</span>
                    <strong>{total}</strong>
                  </span>
                  <span className="scanCart-link">
                    カートを見る <ChevronRight size={15} aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!checkout}
                  onClick={() => {
                    stopCamera();
                    checkout?.();
                  }}
                >
                  会計へ進む
                </button>
              </div>
            ) : null}
          </div>
          {!registration && sheet && (
            <ScanSheet
              detail={sheet}
              editOutOfStock={editOutOfStock}
              createUnregistered={onCreateProduct && unregistered && currentRegistrationHandoff(unregistered) ? createUnregisteredProduct : undefined}
              confirm={(p) => {
                if (!paused.current) return;
                display("");
                void add?.(p);
              }}
              close={() => display("")}
            />
          )}
        </>
      ) : (
        <>
          <Button
            type="button"
            disabled={disabled}
            variant={registration ? "outline" : "default"}
            className={registration ? "productScanButton" : "startScan"}
            onClick={startCamera}
          >
            {registration ? (
              <>
                {scanCode ? <Barcode size={28} /> : <ScanLine size={28} />}
                <span className="productScanText">
                  {scanCode ? <><small>{isRegistrationCodeText(scanCode) ? "読み取った商品バーコード" : "登録済みの商品コード"}</small><b>{scanCode}</b></> : <><b>商品バーコードをスキャン</b><small>市販品のバーコードに対応</small></>}
                </span>
                {scanCode && <span className="productRescan">再スキャン</span>}
              </>
            ) : (
              <>
                <span className="scanIllustration" aria-hidden="true">
                  <QrCode strokeWidth={1.45} />
                  <Barcode strokeWidth={1.45} />
                </span>
                <span>QR・バーコードをスキャン</span>
              </>
            )}
          </Button>
        </>
      )}
    </div>
  );
}
