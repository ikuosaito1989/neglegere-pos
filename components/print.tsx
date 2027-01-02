import {ActionReason} from "./required-field";
import {useNativeResumeView,type NativeRestore} from "./use-native-resume";
import {useRetainedBackScreen} from "./use-retained-back-screen";
import {usePrintCatalogScope} from "./print-picker-images";
import {authorizedCatalogScope} from "./use-product-catalog";
import { native } from "../lib/platform";
import {GuideArt} from "./guide-art";
import { shareCancelled } from "../lib/invite";
import { PrintPreviewImage } from "./print-preview-image";
import {flushSync} from "react-dom";
import {detailTransition} from "../lib/detail-transition";
import { PrintProductPicker } from "./print-product-picker";
import QR from "qrcode";
import { drawLabel, drawMiniQrLabel, miniQrKind, presets } from "../lib/label";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import { scrollToPageTop } from "../lib/scroll";
import {
  copyCount,
  defaults,
  snapshotPrint,
  renderPrintPage,
  printPDF,
  sizes,
  type Options,
  type PrintSnapshot,
} from "../lib/print";
import { startTrackedLoading } from "../lib/loading";
import { download, fail, notify } from "../lib/store";
import {remoteId,useShared} from "../lib/shared";
import {db,type Product} from "../lib/db";
import {useLiveQuery} from "dexie-react-hooks";
export function Print({ products,onProducts,onManual,nativeRestore }: { products: Product[];onProducts?:()=>void;onManual?:()=>void;nativeRestore?:NativeRestore }) {
  const confirmed=useShared(s=>!remoteId||Boolean(s.active?.id===remoteId&&!s.offline&&!s.syncingInitial&&!s.error&&!s.syncError&&!s.pendingCount));
  const cache=useLiveQuery(()=>remoteId?db.sharedSync.get("snapshot"):undefined);
  const scope=usePrintCatalogScope();
  const [o, set] = useState(defaults),
    [counts, count] = useState<Record<string, number>>({}),
    [storedPreview, show] = useState<{
      scope:string;
      snapshot: PrintSnapshot;
      index: number;
      blob: Blob;
      url: string;
    }>(),
    [busy, wait] = useState(false);
  const [printFile, setPrintFile] = useState<File>();
  const preview=storedPreview&&storedPreview.scope===scope?storedPreview:undefined;
  const retained=useRetainedBackScreen<HTMLDivElement>(!!preview,()=>Boolean(scope&&authorizedCatalogScope()===scope));
  const picker = useRef<HTMLDialogElement>(null);
  const [pickerEpoch,setPickerEpoch]=useState(0);
  const previousScope=useRef(scope);
  useNativeResumeView(1,!preview&&!busy,nativeRestore);
  const operation = useRef<AbortController | null>(null);
  const operationScope=useRef<string|undefined>(undefined);
  const previewUrl = useRef<string | undefined>(undefined);
  const sharing = useRef(false);
  const appleStandalone =
    typeof navigator !== "undefined" &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  useEffect(
    () => () => {
      operation.current?.abort();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    },
    [],
  );

  function scopeCurrent(expected:string|undefined){return !!expected&&authorizedCatalogScope()===expected;}
  // The retained paper and generated output are only a local presentation.
  // A store/actor/role change invalidates the old image and copy choices,
  // and an already-running print must not publish its old result.
  useLayoutEffect(()=>{
    if(previousScope.current===scope)return;
    previousScope.current=scope;
    if(operationScope.current&&operationScope.current!==scope)operation.current?.abort();
    picker.current?.close();
    clearPreview();
    count({});
    setPickerEpoch(epoch=>epoch+1);
  },[scope]);
  function clearPreview() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined;
    show(undefined);
    setPrintFile(undefined);
  }
  async function readyPage(blob: Blob, signal: AbortSignal, expected:string) {
    const url=URL.createObjectURL(blob);
    try {
      const image=new Image(); image.src=url;
      await image.decode();
      signal.throwIfAborted();
      if(!scopeCurrent(expected))throw Error("店舗または権限を確認してください");
      return url;
    } catch(error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
  function setPage(snapshot: PrintSnapshot, index: number, blob: Blob, url: string, expected:string) {
    const previous=previewUrl.current;
    previewUrl.current=url;
    show({scope:expected,snapshot,index,blob,url});
    // The old frame may still be in use by the current React commit.
    if(previous) requestAnimationFrame(()=>URL.revokeObjectURL(previous));
  }
  async function run(
    label: string,
    work: (
      signal: AbortSignal,
      progress: (loaded: number, total: number) => void,
    ) => Promise<void>,
  ) {
    const expected=authorizedCatalogScope();
    if (operation.current||!expected) return;
    operationScope.current=expected;
    const controller = new AbortController();
    operation.current = controller;
    wait(true);
    const loading = startTrackedLoading(label, () => controller.abort());
    try {
      await work(controller.signal, loading.progress);
    } catch (e) {
      if (!controller.signal.aborted) fail(e);
    } finally {
      operation.current = null;
      operationScope.current=undefined;
      flushSync(()=>wait(false));
      loading.stop();
    }
  }
  async function prepare(save: boolean) {
    if (!preview || operation.current||!scopeCurrent(preview.scope)) return;
    if (printFile) {
      if (save) download(printFile, printFile.name);
      return;
    }
    await run("PDFを作成中…", async (signal, progress) => {
      const blob = await printPDF(preview.snapshot, signal, progress);
      signal.throwIfAborted();
      if(!scopeCurrent(preview.scope))return;
      const file = new File([blob], "印刷.pdf", { type: "application/pdf" });
      setPrintFile(file);
      if (save) download(file, file.name);
      else notify("PDFを作成しました。もう一度印刷ボタンを押してください");
    });
  }
  async function share(file: File,expected:string) {
    if (sharing.current||!scopeCurrent(expected)) return;
    sharing.current = true;
    try {
      if(native) return await native.shareFile(file,file.name).catch(fail);
      const data = { files: [file] };
      if (navigator.canShare?.(data)) {
        try {
          await navigator.share(data);
          return;
        } catch (error) {
          if (shareCancelled(error))
            return;
        }
      }
      if(!scopeCurrent(expected))return;
      download(file, file.name);
      notify("保存したファイルを開き、共有メニューからプリントしてください");
    } finally {
      sharing.current = false;
    }
  }
  function openPDF(file: File) {
    // Open the generated PDF with its exact physical dimensions. Never mount
    // a hundred raster pages in the application DOM or print just the preview.
    const url = URL.createObjectURL(file);
    const viewer = window.open(url, "_blank");
    if (!viewer) {
      URL.revokeObjectURL(url);
      download(file, file.name);
      notify("保存したPDFを開き、印刷してください");
      return;
    }
    try {
      viewer.opener = null;
    } catch {
      /* PDF viewer may be isolated */
    }
    // PDF readers may continue to access the source until the tab closes.
    const openedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - openedAt >= 60_000 && viewer.closed) {
        window.clearInterval(timer);
        URL.revokeObjectURL(url);
      }
    }, 1000);
  }
  async function print() {
    if (!preview || operation.current||!scopeCurrent(preview.scope)) return;
    if (preview.snapshot.options.paper.includes("L")) {

      if (native || appleStandalone)
        await share(
          new File([preview.blob], "印刷" + (preview.index + 1) + ".jpg", {
            type: "image/jpeg",
          }),preview.scope,
        );
      else window.print();
      return;
    }
    if (!printFile) {
      await prepare(false);
      return;
    }
    // A separate explicit tap after async generation preserves Safari's
    // transient activation for native share and browser PDF popups.
    if (native || appleStandalone) await share(printFile,preview.scope);
    else openPDF(printFile);
  }
  const selectedCount = products.filter(
    (p) => copyCount(counts[p.id]) > 0,
  ).length;
  const catalog = o.kind === "商品一覧";
  const mini = o.kind === miniQrKind;
  const selectedLength = catalog
    ? selectedCount
    : products.reduce((total, p) => total + copyCount(counts[p.id]), 0);
  let previewContent=null;
  if (preview) {
    const { snapshot, index, blob, url, scope:expected } = preview;
    const paper = snapshot.options.paper;
    const [w, h] = sizes[paper];
    const jpeg = paper.includes("L");
    function changePage(next: number) {
      if (next < 0 || next >= snapshot.pageCount) return;
      void run("プレビューを作成中…", async (signal) => {
        const page = await renderPrintPage(snapshot, next, signal);
        const url=await readyPage(page,signal,expected);
        if(!scopeCurrent(expected)){URL.revokeObjectURL(url);return;}
        flushSync(()=>setPage(snapshot,next,page,url,expected));
        scrollToPageTop();
      });
    }
    previewContent=(
      <section data-back-retained-front id="preview">
        <div className="print-preview-heading">
          <BackHeading
            title="印刷プレビュー"
            disabled={busy}
            onBack={() => {
              clearPreview();
            }}
          />
        </div>
        <p>
          {w} × {h} mm ・ 印刷倍率は100%に設定してください
        </p>
        <div className="row">
          {!jpeg && (
            <Button disabled={busy} onClick={() => void prepare(true)}>
              PDFを保存
            </Button>
          )}
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => void print()}
          >
            {appleStandalone
              ? "共有から印刷"
              : jpeg
                ? "直接印刷"
                : "PDFを開いて印刷"}
          </Button>
        </div>
        {!jpeg && !printFile && (
          <p>印刷する場合はPDF作成後にもう一度印刷ボタンを押してください。</p>
        )}
        {!jpeg && printFile && <p>PDF作成済み（{snapshot.pageCount}ページ）</p>}
        {appleStandalone && <p>共有メニューで「プリント」を選んでください。</p>}
        <div className="between" data-print-controls="">
          <Button
            variant="outline"
            disabled={busy || index === 0}
            onClick={() => changePage(index - 1)}
          >
            前へ
          </Button>
          <span role="status">
            {index + 1} / {snapshot.pageCount} ページ
          </span>
          <Button
            variant="outline"
            disabled={busy || index + 1 === snapshot.pageCount}
            onClick={() => changePage(index + 1)}
          >
            次へ
          </Button>
        </div>
        <style>
          {jpeg
            ? "@media print{@page{size:" +
              w +
              "mm " +
              h +
              "mm;margin:0}body *{visibility:hidden}#sheets,#sheets img{visibility:visible}#sheets{position:absolute;inset:0;width:" +
              w +
              "mm;overflow:visible!important;max-width:none!important;border:0}#sheets img{transform:none!important;width:100%;height:" +
              h +
              "mm}nav,header{display:none}}"
            : ""}
        </style>
        <PrintPreviewImage key={url} url={url} index={index} jpeg={jpeg} width={w} height={h}/>
        {jpeg && (
          <Button
            disabled={busy}
            onClick={() => {if(scopeCurrent(expected))download(blob, "印刷" + (index + 1) + ".jpg");}}
          >
            JPEGを保存（{index + 1}）
          </Button>
        )}
      </section>
    );
  }
  if(!products.length&&!preview) return <section className="pos-empty-guide">{confirmed&&(!remoteId||cache?.shop.id===remoteId)?<><GuideArt name="empty-guide/label"/><h2>値札・QRコードを作りましょう</h2><p>商品を登録すると、値札や商品一覧を印刷できます。市販のバーコードや商品一覧からの会計なら印刷は不要です。</p>{onProducts&&<Button onClick={onProducts}>商品を登録する</Button>}<Button variant="ghost" type="button" onClick={onManual} disabled={!onManual}>値札の作り方を見る</Button></>:<p role="status">表示できる商品がありません。店舗のデータを確認してください。</p>}</section>;
  return (
    <>
    <div className="split" {...retained.props}>
      <section>
        <h2>印刷設定</h2>
        <small>市販バーコードや商品一覧で会計する場合は、値札の印刷は不要です。</small>
        <fieldset disabled={busy} className="stack">
          <div className="row">
            <label>
              種類
              <select
                value={o.kind}
                onChange={(e) =>
                  set({ ...o, kind: e.target.value, paper: "A4" })
                }
              >
                {["シール", "タグ", miniQrKind, "商品一覧", "メニュー"].map((v) => (
                  <option key={v} value={v}>
                    {v === "シール"
                      ? "横長（シール）"
                      : v === "タグ"
                        ? "縦長（タグ）"
                        : v === miniQrKind ? "QRミニラベル" : v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              用紙
              <select
                value={o.paper}
                onChange={(e) =>
                  set({ ...o, paper: e.target.value as Options["paper"] })
                }
              >
                {Object.keys(sizes)
                  .filter((k) =>
                    catalog ? k === "A4" : k !== "A3" || o.kind === "メニュー",
                  )
                  .map((v) => (
                    <option key={v} value={v}>
                      {v}
                      {v.includes("L") ? "判 JPEG" : " PDF"}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <small>{o.kind==="シール"?"横長の値札はシールや普通の用紙で。":o.kind==="タグ"?"縦長の値札は商品につけるタグに。":mini?"商品名・QR・No.・商品コードだけの正方形。価格や枠は印刷しません。":o.kind==="商品一覧"?"レジで商品一覧のコードを読み取るための用紙です。":"商品名・写真・金額をメニューとして見せられます。"}PDFは普通のコピー用紙やコンビニでも印刷できます。倍率100％で印刷してください。</small>
          {mini && <div className="mini-qr-sample"><DesignSample design={miniQrKind} portrait={false}/></div>}
          {!catalog && !mini && o.kind !== "メニュー" && (
            <fieldset className="min-w-0">
              <legend className="mb-2 font-bold">デザイン</legend>
              <div className="design-options">
                {[
                  "シンプル",
                  "スーパー風",
                  "セレクトショップ風",
                  "ナチュラル",
                ].map((design) => (
                  <label key={design}>
                    <span>
                      <input
                        type="radio"
                        name="label-design"
                        value={design}
                        checked={o.design === design}
                        onChange={() => set({ ...o, design })}
                      />
                      {design}
                    </span>
                    <DesignSample
                      design={design}
                      portrait={o.kind === "タグ"}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="row">
            {catalog ? (
              <small>A4縦・1ページ9商品</small>
            ) : o.kind === "メニュー" ? (
              <label>
                QR（mm）
                <select
                  value={o.qr}
                  onChange={(e) => set({ ...o, qr: +e.target.value })}
                >
                  {[15, 20, 25].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label>
                ラベルサイズ
                <select
                  value={mini ? o.miniSize : o.size}
                  onChange={(e) => set(mini ? { ...o, miniSize: e.target.value } : { ...o, size: e.target.value })}
                >
                  {Object.entries(presets).map(([size, n]) => (
                    <option key={size} value={size}>
                      {size}（{mini || o.kind === "タグ" ? n : 2 * n}×
                      {!mini && o.kind === "タグ" ? 2 * n : n}mm）
                    </option>
                  ))}
                  <option>カスタム</option>
                </select>
              </label>
            )}
            <label>
              余白（mm）
              <select
                value={o.margin}
                onChange={(e) => set({ ...o, margin: Number(e.target.value) })}
              >
                <option value={0}>なし（0 mm）</option>
                <option value={5}>標準（5 mm）</option>
                <option value={10}>広め（10 mm）</option>
              </select>
            </label>
          </div>
          {mini && o.miniSize === "カスタム" && (
            <label>
              一辺（mm）
              <input type="number" min={20} step="0.1" value={o.miniEdge || ""}
                onChange={(e) => set({ ...o, miniEdge: Number(e.target.value) })}/>
              <small>最小20mm。QRは自動調整されます。</small>
            </label>
          )}
          {!catalog && !mini && o.kind !== "メニュー" && o.size === "カスタム" && (
            <>
              <div className="row">
                {(["long", "short"] as const).map((key) => (
                  <label key={key}>
                    {(key === "long") === (o.kind === "シール") ? "幅" : "高さ"}
                    （mm）
                    <input
                      type="number"
                      min={key === "long" ? 40 : 20}
                      step="0.1"
                      value={o[key] || ""}
                      onChange={(e) =>
                        set({ ...o, [key]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
              <p>最小は長辺40mm・短辺20mm。QRは自動調整されます。</p>
            </>
          )}
          {!catalog && !mini && (
            <div className="row">
              {(["name", "price", "photo"] as const).map((k, i) =>
                k === "photo" && o.kind !== "メニュー" ? null : (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={o[k]}
                      onChange={() => set({ ...o, [k]: !o[k] })}
                    />{" "}
                    {["商品名", "価格", "写真"][i]}
                  </label>
                ),
              )}
            </div>
          )}
          <h2>印刷する商品</h2>{selectedCount===0&&<small>「印刷する商品を選ぶ」から対象と枚数を選んでください。</small>}
          <div className="print-picker-entry">
            <p>
              {products.length
                ? selectedCount +
                  "商品を選択中" +
                  (!catalog ? "・" + selectedLength + "枚" : "")
                : "先に商品を登録してください。"}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={!products.length}
              onClick={() => {
                const dialog = picker.current;
                if (!dialog || dialog.open||preview||busy||!scopeCurrent(scope)) return;
                dialog.showModal();
                // Safari may choose a different autofocus target. Reinforce
                // the static anchor without focusing a form control.
                dialog
                  .querySelector<HTMLElement>(".print-picker-controls")
                  ?.focus({ preventScroll: true });
              }}
            >
              印刷する商品を選ぶ
            </Button>
          </div>
        </fieldset>
        <ActionReason id="print-selection-reason" reason={!selectedLength&&!busy&&"印刷する商品を選んでください。"}/>
        <Button
          aria-describedby={!selectedLength&&!busy?"print-selection-reason":undefined}
          disabled={!selectedLength || busy}
          onClick={() => {
            const expected=authorizedCatalogScope();if(!expected||expected!==scope)return;
            void run("プレビューを作成中…", async (signal) => {
              const snapshot = await snapshotPrint(products, counts, o, signal);
              const page = await renderPrintPage(snapshot, 0, signal);
              const url=await readyPage(page,signal,expected);
              try {
                await detailTransition("forward",()=>{
                  if(signal.aborted||!scopeCurrent(expected))return false;
                  retained.capture();
                  setPage(snapshot,0,page,url,expected);
                  setPrintFile(undefined);
                  scrollToPageTop();
                });
              } finally {
                if(previewUrl.current!==url)URL.revokeObjectURL(url);
              }
            });
          }}
        >
          {busy ? "作成中…" : "プレビューを作成（" + selectedLength + "点）"}
        </Button>
      </section>
      <PrintProductPicker
        key={pickerEpoch} dialog={picker}
        products={products}
        counts={counts}
        catalog={catalog}
        onDecide={scrollToPageTop}
        update={(change) => {
          count(change);
        }}
      />
    </div>
    {previewContent}
    </>
  );
}

const sample = {
  id: "P1234567890ABCDEF",
  productNumber: 1,
  name: "手作りポーチ",
  price: 1500,
  taxRate: 10,
} as const;

function DesignSample({
  design,
  portrait,
}: {
  design: string;
  portrait: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mini = design === miniQrKind;
  const width = mini ? 360 : portrait ? 240 : 480;
  const height = mini ? 360 : portrait ? 480 : 240;
  useEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    let cancelled = false;
    QR.toCanvas(sample.id, { margin: 4, scale: 12, errorCorrectionLevel: "M" })
      .then((qr) => {
        if (cancelled) return;
        ctx.save();
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = false;
        const pixelsPerMm = mini ? 12 : 8;
        ctx.scale(pixelsPerMm, pixelsPerMm);
        if (mini) drawMiniQrLabel(ctx, sample, qr, 30);
        else drawLabel(
          ctx,
          sample,
          qr,
          width / pixelsPerMm,
          height / pixelsPerMm,
          true,
          true,
          design,
        );
        ctx.restore();
      })
      .catch(fail);
    return () => {
      cancelled = true;
    };
  }, [design, mini, width, height]);
  return (
    <canvas ref={canvas} width={width} height={height} aria-hidden={!mini || undefined} role={mini ? "img" : undefined} aria-label={mini ? "QRミニラベルのサンプル" : undefined}/>
  );
}
