import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import { interactionFeedback } from "../lib/interaction-feedback";
import { openCamera,codeReader } from "../lib/capture";
import { maskedErrorType } from "../lib/public-error";
import { BackHeading } from "./back-heading";
import { ScanGate, scanArea } from "../lib/scan";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, QrCode, Barcode, ScanLine, ShoppingCart } from "lucide-react";
import { lookup, type Product } from "../lib/db";
import { lookupScannedProductNumber, scanProductNumberDigits } from "../lib/scan-product-number";
import { notify, fail, insufficientStock, usePOS } from "../lib/store";
import { Button } from "./button";
import { ScanTools, ScanSheet, toggleLight, readCodePhoto } from "./scan-tools";
import {BenefitArt} from "./benefit-art";
import { useLiveQuery } from "dexie-react-hooks";
import { readSound, prepareAudio, playSound } from "../lib/scan-sound";
import { isRegistrationCodeText, isRegistrationBarcode, registrationBarcodeNotice, type ScannedCode } from "../lib/product-code";
import { currentRegistrationHandoff, productRegistrationScope, registrationHandoff, registeredScanCode, type ProductRegistrationHandoff } from "../lib/product-registration";
const numberDebounce = 300;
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
  onSelectProduct,
  scanCode,
  scanCodeRegistered,
  disabled,
}: {
  total?: string;
  checkout?: () => void;
  onViewCart?: () => void;
  editOutOfStock?: (p: Product) => void;
  onCreateProduct?: (handoff: ProductRegistrationHandoff) => void;
  add?: (p: Product) => boolean | Promise<boolean>;
  onCapture?: (value: ScannedCode) => boolean;
  // Inventory uses the same exact-code and number lookup, but never the POS cart.
  onSelectProduct?: (p: Product) => boolean;
  scanCode?: string | null;
  scanCodeRegistered?: boolean;
  disabled?: boolean;
}) {
  const registration = !!onCapture;
  const selecting = !!onSelectProduct;
  const selectLatest=useRef(onSelectProduct);
  const closeSelection=useRef<()=>void>(()=>{});
  useEffect(()=>{selectLatest.current=onSelectProduct;},[onSelectProduct]);
  const [active, set] = useState(false),
    [box, mark] = useState<React.CSSProperties>(),
    [lit, light] = useState(false),
    [sheet, show] = useState<string | Product>(""),
    [timing, measure] = useState("");
  const [unregistered, setUnregistered] = useState<ProductRegistrationHandoff>();
  const openingRegistration = useRef(false);
  const video = useRef<HTMLVideoElement>(null),
    videoHost = useRef<HTMLDivElement>(null),
    audio = useRef<AudioContext | null>(null);
  useEffect(() => { if (video.current) video.current.dataset.timing = timing; }, [timing]);
  const sound = useLiveQuery(readSound);
  const latestSound = useRef(sound);
  useEffect(() => {
    latestSound.current = sound;
  }, [sound]);
  const guide = useRef<HTMLDivElement>(null);
  const [locked, lock] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // The live camera is portaled outside main. Register its actual Back once;
  // The live video is not an interactive player. Its camera surface and scan
  // frame may return; active number editing/scan actions retain ownership.
  useSurfaceBackSwipe(active,()=>panel.current);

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
  const [numberStatus, setNumberStatus] = useState("");
  // Dexie re-runs this indexed read on live product updates, including
  // shared-store synchronization. The store database is pinned to this page.
  const numberDigits = useLiveQuery(() => registration ? undefined : scanProductNumberDigits(), [registration]);
  const numberEntry = useRef(false);
  const numberEpoch = useRef(0);
  const numberInput = useRef<HTMLInputElement>(null);
  const numberPending = useRef(false);
  const numberCompleting = useRef(false);
  const numberTimer = useRef<number | undefined>(undefined);
  const numberValue = useRef("");
  const acceptedNumber = useRef("");
  const rejectedNumber = useRef(false);
  const composingNumber = useRef(false);
  const imeEnter = useRef(false);
  const activeRef = useRef(false);
  const cameraScope = useRef("");
  const cancelNumberAttempt = useCallback(() => {
    window.clearTimeout(numberTimer.current);
    numberTimer.current = undefined;
    numberEpoch.current++;
    numberPending.current = false;
    numberCompleting.current = false;
  }, []);
  const resetNumber = useCallback(() => {
    cancelNumberAttempt();
    numberValue.current = "";
    acceptedNumber.current = "";
    rejectedNumber.current = false;
    numberEntry.current = false;
    composingNumber.current = false;
    imeEnter.current = false;
    setNumber("");
    setNumberFocused(false);
    setNumberStatus("");
  }, [cancelNumberAttempt]);
  useEffect(() => () => {
    activeRef.current = false;
    cameraScope.current = "";
    cancelNumberAttempt();
  }, [cancelNumberAttempt]);
  const rejectNumber = useCallback((message: string, limit: number | undefined) => {
    cancelNumberAttempt();
    // Never keep the truncated prefix of an overlong paste. Also do not let
    // the retained previous value automatically match or submit after a
    // rejected edit: the user must deliberately change it again.
    if (limit === undefined || acceptedNumber.current.length > limit) acceptedNumber.current = "";
    numberValue.current = acceptedNumber.current;
    rejectedNumber.current = true;
    setNumber(acceptedNumber.current);
    setNumberStatus(message);
  }, [cancelNumberAttempt]);
  useEffect(() => {
    if (numberDigits === undefined || composingNumber.current ||
        numberValue.current.length <= numberDigits) return;
    rejectNumber(`最大${numberDigits}桁に変わりました。番号を入力し直してください。`, numberDigits);
  }, [numberDigits, rejectNumber]);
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
    if(selecting){
      // A counted product may legitimately have zero stock. Bypass checkout
      // availability/cart rules and close the camera on the exact selection.
      if(!activeRef.current||cameraScope.current!==productRegistrationScope()||!selectLatest.current?.(product))return false;
      interactionFeedback("scan");
      playSound(audio.current,latestSound.current);
      closeSelection.current();
      return true;
    }
    const unavailable = insufficientStock(product);
    const canEdit = canEditStock && product.stock === 0;
    display(unavailable && !canEdit ? "" : product);
    if (unavailable && !canEdit) notify("在庫が不足しています");
    interactionFeedback(unavailable ? "error" : "scan");
    playSound(audio.current, latestSound.current, unavailable);

    return !unavailable;
  }, [display, canEditStock, selecting]);
  const showUnregistered = useCallback((handoff?: ProductRegistrationHandoff) => {

    display("未登録の商品コードです");
    interactionFeedback("error");
    playSound(audio.current, latestSound.current, true);
    if (!handoff) return;
    const shown = version.current;
    void registeredScanCode(handoff.value.code).then(exists => {
      if (!exists && shown === version.current && currentRegistrationHandoff(handoff))
        setUnregistered(handoff);
    }).catch(() => {});
  }, [display]);
  function changeNumber(value: string, composing = composingNumber.current) {
    if (document.activeElement !== numberInput.current) { resetNumber(); return; }
    cancelNumberAttempt();
    numberEntry.current = true;
    if (composing) {
      // Let the IME compose normally, without checking or truncating its
      // intermediate text. Only committed input can trigger a match.
      numberValue.current = value;
      setNumber(value);
      setNumberStatus("");
      return;
    }
    if (rejectedNumber.current && value === acceptedNumber.current) {
      // The input event following a rejected IME commit may report the
      // restored previous value. Keep it blocked, never the composing text.
      numberValue.current = acceptedNumber.current;
      setNumber(acceptedNumber.current);
      setNumberStatus(current => current || "番号を入力し直してください");
      return;
    }
    if (numberDigits === undefined || value.length > numberDigits) {
      rejectNumber(numberDigits === undefined ? "最大桁数を確認中です" :
        `最大${numberDigits}桁まで入力できます。番号を入力し直してください。`, numberDigits);
      return;
    }
    if (!/^[0-9０-９]*$/.test(value)) {
      rejectNumber("数字で入力してください", numberDigits);
      return;
    }
    numberValue.current = acceptedNumber.current = value;
    rejectedNumber.current = false;
    setNumber(value);
    setNumberStatus("");
    if (!value) return;
    const scope = productRegistrationScope();
    const epoch = numberEpoch.current;
    numberTimer.current = window.setTimeout(() => {
      numberTimer.current = undefined;
      if (epoch === numberEpoch.current) void matchNumber(value, false, scope);
    }, numberDebounce);
  }
  function focusNumber() {
    numberEntry.current = true;
    setNumberFocused(true);
    mark(undefined);
    // Audio activation belongs to the user's tap, not the delayed lookup.
    audio.current = prepareAudio(audio.current);
  }
  function blurNumber() {
    setNumberFocused(false);
    // An explicit keyboard submit may dismiss the keyboard before the async
    // lookup completes. A normal blur cancels a partial input and resumes scan.
    if (!numberCompleting.current) resetNumber();
  }
  async function matchNumber(value: string, explicit: boolean, scope = productRegistrationScope()) {
    if (!activeRef.current || registration || paused.current || composingNumber.current ||
        document.hidden || rejectedNumber.current || !value || numberValue.current !== value ||
        cameraScope.current !== scope || productRegistrationScope() !== scope ||
        (numberPending.current && (!explicit || numberCompleting.current))) return;
    cancelNumberAttempt();
    const key = numberEpoch.current;
    const shown = version.current;
    numberPending.current = true;
    numberCompleting.current = explicit;
    try {
      const result = await lookupScannedProductNumber(value, explicit);
      if (!activeRef.current || key !== numberEpoch.current || shown !== version.current ||
          scope !== productRegistrationScope() || paused.current || document.hidden ||
          composingNumber.current || rejectedNumber.current || numberValue.current !== value) return;
      if (result.kind === "match") {
        resetNumber();
        numberInput.current?.blur();
        showProduct(result.product);
      } else if (document.activeElement !== numberInput.current) {
        resetNumber();
      } else if (result.kind === "too-long") {
        rejectNumber(`最大${result.limit}桁まで入力できます。番号を入力し直してください。`, result.limit);
      } else {
        // A partial/unregistered number never opens a dialog or plays an error
        // tone. When a longer printed number shares the prefix, keep typing.
        setNumberStatus(result.kind === "ambiguous"
          ? "表示の番号を入力、または完了キー・枠タップで確定"
          : "一致する商品番号がありません");
      }
    } catch (error) {
      if (activeRef.current && key === numberEpoch.current && scope === productRegistrationScope()) fail(error);
    } finally {
      if (key === numberEpoch.current) {
        numberPending.current = false;
        numberCompleting.current = false;
        if (activeRef.current && document.activeElement !== numberInput.current) resetNumber();
      }
    }
  }
  function submitNumber(event: React.FormEvent) {
    event.preventDefault();
    if (composingNumber.current || imeEnter.current) { imeEnter.current = false; return; }
    audio.current = prepareAudio(audio.current);
    void matchNumber(numberValue.current, true);
  }
  function completeNumberInGuide(event: React.PointerEvent) {
    // iPhone's numeric keypad may have no Return key. Tapping the scan frame
    // deliberately completes the current number without an extra button.
    if (!numberFocused || !numberValue.current || composingNumber.current || registration) return;
    event.preventDefault();
    audio.current = prepareAudio(audio.current);
    void matchNumber(numberValue.current, true);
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
    cameraScope.current = "";
    resetNumber();
    retry.current = false;
    light(false);
    mark(undefined);
    lock(false);
    set(false);

    if (document.fullscreenElement === panel.current && panel.current)
      return document.exitFullscreen().catch(() => {});
  }, [display, resetNumber]);
  useEffect(()=>{closeSelection.current=()=>{void stopCamera();};},[stopCamera]);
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
      interactionFeedback("scan");
      const successAudio = audio.current;
      audio.current = null;
      try {
        playSound(successAudio, latestSound.current);
      } catch (error) {
        console.warn("POS audio", {code:"A01",type:maskedErrorType(error)});
      } finally {
        if (successAudio) window.setTimeout(() => {
          if (successAudio.state !== "closed") void successAudio.close().catch(error=>console.warn("POS audio",{code:"A02",type:maskedErrorType(error)}));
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
      promise = openCamera(cameraConstraints);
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
    cameraScope.current = productRegistrationScope();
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
    let suspendEpoch = 0, started = false, lastResume = -Infinity, focusLost = false;
    let restoreFrame = 0;
    const canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const container = panel.current!;
    const host = videoHost.current!;
    // A fresh element creates a fresh native video layer on iOS. Merely
    // reassigning srcObject on the old element can leave its compositor layer
    // letterboxed after switching apps even when its DOM rectangle is correct.
    function createVideo() {
      const el = document.createElement("video");
      el.muted = el.defaultMuted = true;
      el.playsInline = true;
      el.setAttribute("webkit-playsinline", "");
      el.dataset.timing = video.current?.dataset.timing ?? "";
      Object.assign(el.style,{width:"100%",height:"100%",left:"0px",top:"0px",objectFit:"cover"});
      host.replaceChildren(el);
      video.current = el;
      el.addEventListener("resize", fitVideo);
      el.addEventListener("emptied", maskUnavailableVideo);
      el.addEventListener("pause", maskUnavailableVideo);
      el.addEventListener("waiting", maskUnavailableVideo);
      return el;
    }
    let v = createVideo();
    // Use explicit aspect-correct dimensions and offsets instead of a translated
    // full-size video. This avoids WebKit restoring a stale transformed layer
    // and keeps decoder crop coordinates aligned with the displayed image.
    function maskUnavailableVideo() {
      if (v.paused || v.readyState < 2 || !v.videoWidth || !v.videoHeight)
        v.removeAttribute("data-camera-ready");
    }
    function removeVideoListeners() {
      v.removeEventListener("resize", fitVideo);
      v.removeEventListener("emptied", maskUnavailableVideo);
      v.removeEventListener("pause", maskUnavailableVideo);
      v.removeEventListener("waiting", maskUnavailableVideo);
    }
    function fitVideo() {
      if (!v.videoWidth || !v.videoHeight || !container.clientWidth || !container.clientHeight || closed) {
        // The decoder may be waiting on a worker reply; do not display an
        // unfitted/stale video during a native viewport or video resize.
        v.removeAttribute("data-camera-ready");
        return false;
      }
      const scale = Math.max(container.clientWidth / v.videoWidth, container.clientHeight / v.videoHeight);
      const width = Math.ceil(v.videoWidth * scale);
      const height = Math.ceil(v.videoHeight * scale);
      const left = Math.floor((container.clientWidth - width) / 2);
      const top = Math.floor((container.clientHeight - height) / 2);
      for (const [key, value] of Object.entries({ width, height, left, top })) {
        const property = key as "width" | "height" | "left" | "top";
        const size = value + "px";
        if (v.style[property] !== size) v.style[property] = size;
      }
      return true;
    }
    const resize = new ResizeObserver(fitVideo);
    resize.observe(container);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", fitVideo);
    window.addEventListener("resize", fitVideo);
    function detachVideo() {
      v.removeAttribute("data-camera-ready");
      v.pause();
      v.srcObject = null;
    }
    function markSuspended() {
      if (!started || closed || restoreNeeded) return;
      restoreNeeded = true;
      suspendEpoch++;
      ignoreBefore = performance.now();
      detachVideo();
      // Stop the native capture session while the app is backgrounded, not
      // just its video playback. A still-live track can also be stale on iOS.
      stream?.getTracks().forEach(track => track.stop());
      if (numberEntry.current || numberPending.current) {
        resetNumber();
        numberInput.current?.blur();
      }
      mark(undefined);
      lock(false);
    }
    async function restoreCamera() {
      if (!restoreNeeded || !started || recovering || closed || document.hidden || focusLost || !stream) return;
      restoreNeeded = false;
      recovering = true;
      const epoch = suspendEpoch;
      ignoreBefore = performance.now();
      try {
        detachVideo();
        stream.getTracks().forEach(track => track.stop());
        const replacement = await openCamera(cameraConstraints);
        if (closed || request.cancelled || epoch !== suspendEpoch || document.hidden) {
          replacement.getTracks().forEach(track => track.stop());
          if (!closed) restoreNeeded = true;
          return;
        }
        request.stream = stream = replacement;
        light(false);
        removeVideoListeners();
        v = createVideo();
        v.srcObject = stream;
        configureFocus(stream.getVideoTracks()[0]);
        await v.play();
        if (closed || epoch !== suspendEpoch || document.hidden) {
          if (!closed) markSuspended();
          return;
        }
        fitVideo();
        lastResume = performance.now();
        cancelAnimationFrame(restoreFrame);
        restoreFrame = requestAnimationFrame(() => {
          if (!closed) fitVideo();
          restoreFrame = requestAnimationFrame(() => { if (!closed) fitVideo(); });
        });
      } catch (cause) {
        if (!closed && (epoch !== suspendEpoch || document.hidden)) restoreNeeded = true;
        else error("カメラを再開できませんでした。もう一度スキャンしてください", cause);
      } finally {
        recovering = false;
        if (restoreNeeded && !closed && !document.hidden && !focusLost) void restoreCamera();
      }
    }
    function visibility() {
      if (document.hidden) markSuspended();
      else { focusLost = false; void restoreCamera(); }
    }
    function pageShow(event: PageTransitionEvent) {
      if (event.persisted) { focusLost = false; markSuspended(); void restoreCamera(); }
    }
    // WebKit Home Screen mode can signal foregrounding via focus instead of a
    // reliable visibilitychange. De-duplicate the focus/visibility event pair.
    const installedIOS = document.documentElement.hasAttribute("data-ios-standalone");
    function blur() { if (installedIOS && started) { focusLost = true; markSuspended(); } }
    function focus() {
      focusLost = false;
      if (installedIOS && started && !recovering && !restoreNeeded && performance.now() - lastResume > 1000)
        markSuspended();
      void restoreCamera();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", markSuspended);
    window.addEventListener("pageshow", pageShow);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    function configureFocus(track: MediaStreamTrack | undefined) {
      // Some WebKit media tracks expose getCapabilities but throw on query.
      try {
        const caps = track?.getCapabilities?.() as
          (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (caps?.focusMode?.includes("continuous")) {
          void track!.applyConstraints({
            advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
          }).catch(() => {});
        }
      } catch (cause) {
        console.warn("Scanner autofocus unavailable", {code:"C01",type:maskedErrorType(cause)});
      }
    }
    function error(message: string, cause?: unknown) {
      if (!closed) {
        console.warn("Scanner startup/read failure", {code:"C02",stage:startupStage,type:maskedErrorType(cause)});
        notify(message);
        stopCamera();
      }
    }
    const readerError = "コード読み取りの準備に失敗しました。通信状況を確認して再度お試しください";
    let startupStage: "reader" | "camera" | "playback" | "frame" = "reader";
    function frame() {
      if (closed) return;
      const ready =
        !restoreNeeded && !recovering && !document.hidden && !v.paused &&
        v.readyState >= 2 &&
        stream?.getVideoTracks().some(track => track.readyState === "live" && !track.muted) &&
        fitVideo();
      v.toggleAttribute("data-camera-ready", Boolean(ready));
      if (
        paused.current || numberEntry.current || numberPending.current ||
        document.hidden || recovering || restoreNeeded ||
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
      worker = codeReader();
      worker.onerror = (event) => error(readerError, event);
      worker.onmessage = async ({ data }) => {
        if (closed) return;
        if (data.error) return error(readerError, data.error);
        if (paused.current || numberEntry.current || numberPending.current || recovering || restoreNeeded || document.hidden || captured < ignoreBefore) {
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
            if (paused.current || numberEntry.current || numberPending.current || recovering || restoreNeeded || document.hidden || captured < ignoreBefore || lookupVersion !== version.current || lookupNumberEpoch !== numberEpoch.current) {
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
      configureFocus(stream.getVideoTracks()[0]);
      startupStage = "playback";
      // Keep the live video visible for WebKit's inline playback policy.
      // Intrinsic dimensions only gate the decoder, never video visibility.
      await v.play();
      if (closed || request.cancelled) return;
      startupStage = "frame";
      started = true;
      lastResume = performance.now();
      if (document.hidden) markSuspended();
      else fitVideo();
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
      removeVideoListeners();
      vv?.removeEventListener("resize", fitVideo);
      window.removeEventListener("resize", fitVideo);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", markSuspended);
      window.removeEventListener("pageshow", pageShow);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      cancelAnimationFrame(restoreFrame);
      v.removeAttribute("data-camera-ready");
      v.pause();

      if (cameraRequest.current === request) cameraRequest.current = null;
      cancelRequest(request);
      worker?.terminate();
      v.srcObject = null;
      if (video.current === v) video.current = null;
      host.replaceChildren();
      if (audio.current && audio.current.state !== "closed") void audio.current.close().catch(error=>console.warn("POS audio",{code:"A02",type:maskedErrorType(error)}));
      audio.current = null;
    };
  }, [active, stopCamera, showUnregistered, showProduct, registration, resetNumber]);
  const content = (
    <div
      ref={panel}
      data-full={active}
      data-number-entry={numberFocused || undefined}
      className={"scanner " + (registration ? "registrationScanner " : "") + (active ? "active " : "")}
    >
      {active ? <div className="scanCamera" ref={videoHost} /> :
        <video data-timing={timing} muted playsInline hidden />}

      {active ? (
        <>
          <div ref={guide} className="target" onPointerDown={completeNumberInGuide}>
            {registration ? <>
              <span className="searchFrame" data-found={!!box} aria-hidden="true" />
              <span className={"aim" + (box ? " found" : "")} style={box} aria-hidden="true" />
            </> : box ? (
              <span key="checkout-found" className="aim checkoutAim found" style={box} aria-hidden="true" />
            ) : (
              // Animate only the decoration, never the target used to crop the
              // decoded video. Distinct nodes prevent overlapping/fading frames.
              <span key="checkout-waiting" className="searchFrame checkoutSearchFrame" aria-hidden="true" />
            )}
          </div>
          <div className="scanTop">
            <BackHeading slide={false} title={registration ? "商品バーコードをスキャン" : selecting?"在庫の商品をスキャン":"スキャン"} onBack={stopCamera} />
          </div>
          <div className="scanFoot">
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
            {registration && <div className="scanNotice" aria-live="polite">{sheet && typeof sheet === "string" ? sheet === "busy" ? "写真を確認中…" : sheet : message || "商品バーコードを枠内に合わせてください"}</div>}
            {registration && <button type="button" className="retryScan" onClick={stopCamera}>キャンセル</button>}
            {!registration && !sheet && (
              <form className="scanNumber" onSubmit={submitNumber} noValidate>
                <div className="scanNumberLabel">
                  <label htmlFor="scan-product-number">商品番号</label>
                  <small id="scan-number-limit">{numberDigits === undefined ? "桁数を確認中" : `最大${numberDigits}桁`}</small>
                </div>
                {/* Native maxlength silently truncates pasted input. Validate the
                    entire edit in changeNumber instead so a wrong prefix can
                    never be treated as the scanned number. */}
                <input id="scan-product-number" ref={numberInput} value={number}
                  inputMode="numeric" pattern="[0-9０-９]*" autoComplete="off"
                  disabled={numberDigits === undefined} data-max-digits={numberDigits}
                  placeholder="番号を入力" enterKeyHint="done"
                  aria-describedby={numberStatus ? "scan-number-limit scan-number-status" : "scan-number-limit"}
                  onFocus={focusNumber}
                  onBlur={blurNumber}
                  onCompositionStart={() => {
                    composingNumber.current = true;
                    imeEnter.current = false;
                    cancelNumberAttempt();
                    setNumberStatus("");
                  }}
                  onCompositionEnd={e => {
                    composingNumber.current = false;
                    changeNumber(e.currentTarget.value, false);
                  }}
                  onKeyDown={e => {
                    // Enter during IME composition only commits the composing
                    // text; it must not submit a different partial number.
                    if (e.key === "Enter") imeEnter.current = composingNumber.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
                  }}
                  onChange={e => changeNumber(e.target.value, composingNumber.current || (e.nativeEvent as InputEvent).isComposing)} />
                {numberStatus && <span id="scan-number-status" className="scanNumberStatus" role="status">{numberStatus}</span>}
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
            {!registration && !selecting && !numberFocused && cart.length > 0 ? (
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
              cancelBusy={() => {
                // Cancel the pending photo result as soon as the sheet accepts
                // dismissal. Keep the old opaque sheet and live scan paused
                // until Motion finishes; never discard a newer read/scope.
                const cancelled=++version.current;
                const scope=cameraScope.current;
                return ()=>{
                  if(activeRef.current&&scope===cameraScope.current&&cancelled===version.current) display("");
                };
              }}
            />
          )}
        </>
      ) : (
        <>
          {registration && scanCode ? (
            <div className="product-code-scan-row">
              <Barcode size={28} aria-hidden="true" />
              <span className="productScanText">
                <small>{isRegistrationCodeText(scanCode) ? scanCodeRegistered ? "登録済みバーコード" : "読み取った商品バーコード" : "登録済みの商品コード"}</small>
                <b>{scanCode}</b>
              </span>
              <Button type="button" disabled={disabled} variant="ghost" className="productScanButton productRescan" onClick={startCamera}>再スキャン</Button>
            </div>
          ) : (
            <Button
              type="button"
              disabled={disabled}
              variant={registration || selecting ? "outline" : "default"}
              className={registration ? "productScanButton" : selecting ? "inventory-scan-button" : "startScan"}
              aria-label={registration?"商品バーコードをスキャン":selecting?"バーコードを読む":undefined}
              onClick={startCamera}
            >
              {registration ? <>
                <BenefitArt kind="barcode"/>
                <span className="productScanText">
                  <b>市販品のバーコード</b><small>そのままレジで使えます</small>
                </span><span className="product-scan-icon"><ScanLine size={23} aria-hidden="true"/></span>
              </> : selecting ? <><ScanLine size={22} aria-hidden="true"/><span>バーコードを読む</span></> : <>
                <span className="scanIllustration" aria-hidden="true">
                  <QrCode strokeWidth={1.45} />
                  <Barcode strokeWidth={1.45} />
                </span>
                <span>QR・バーコードをスキャン</span>
              </>}
            </Button>
          )}
        </>
      )}
    </div>
  );
  // In iOS Home Screen mode main is a fixed scrolling pane that clips native
  // composited descendants. Mount the fullscreen surface directly under body
  // so neither the scroll pane nor its slide animation can crop the camera.
  return active ? createPortal(content, document.body) : content;
}
