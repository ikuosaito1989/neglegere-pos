import { PrintProductPicker } from "./print-product-picker";
import QR from "qrcode";
import { drawLabel, presets } from "../lib/label";
import { useEffect, useRef, useState } from "react";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import { scrollToPageTop } from "../lib/scroll";
import { defaults, pages, pdf, sizes, type Options } from "../lib/print";
import { download, fail, notify } from "../lib/store";
import type { Product } from "../lib/db";
export function Print({ products }: { products: Product[] }) {
  const [o, set] = useState(defaults),
    [counts, count] = useState<Record<string, number>>({}),
    [images, show] = useState<string[]>([]),
    [busy, wait] = useState(false);
  const [printFile, setPrintFile] = useState<File>();
  const appleStandalone =
    typeof navigator !== "undefined" &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  async function print() {
    if (!appleStandalone) {
      window.print();
      return;
    }
    if (!printFile) return;
    const data = { files: [printFile] };
    if (!navigator.canShare?.(data)) {
      download(printFile, printFile.name);
      notify("保存したPDFを開き、共有メニューからプリントしてください");
      return;
    }
    try {
      await navigator.share(data);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      download(printFile, printFile.name);
      notify("保存したPDFを開き、共有メニューからプリントしてください");
    }
  }
  const picker = useRef<HTMLDialogElement>(null);
  const selectedCount = products.filter((p) => counts[p.id] > 0).length;
  const catalog = o.kind === "商品一覧";
  const selected = catalog
    ? products.filter((p) => counts[p.id] > 0)
    : products.flatMap((p) =>
        Array(Math.min(500, Math.max(0, Math.floor(counts[p.id] || 0)))).fill(
          p,
        ),
      );
  const [w, h] = sizes[o.paper];
  if (images.length) {
    return (
      <section id="preview">
        <div className="print-preview-heading">
          <BackHeading
            title="印刷プレビュー"
            onBack={() => {
              show([]);
              setPrintFile(undefined);
              scrollToPageTop();
            }}
          />
        </div>
        <p>
          {w} × {h} mm ・ 印刷倍率は100%に設定してください
        </p>
        <div className="row">
          {o.paper.startsWith("A") && (
            <Button
              onClick={() =>
                pdf(images, o.paper)
                  .then((b) => download(b, "印刷.pdf"))
                  .catch(fail)
              }
            >
              PDFを保存
            </Button>
          )}
          <Button variant="outline" onClick={print}>
            {appleStandalone ? "共有から印刷" : "直接印刷"}
          </Button>
        </div>
        {appleStandalone && (
          <p>共有メニューで「プリント」を選んでください。</p>
        )}
        <style>
          {"@media print{@page{size:" +
            w +
            "mm " +
            h +
            "mm;margin:0}body *{visibility:hidden}#sheets,#sheets img{visibility:visible}#sheets{position:absolute;inset:0;width:" +
            w +
            "mm}#sheets img{break-after:page;width:100%;height:" +
            h +
            "mm}#sheets a{display:none}nav,header{display:none}}"}
        </style>
        <div id="sheets">
          {images.map((src, i) => (
            <div key={i}>
              <img src={src} alt={"プレビュー " + (i + 1)} />
              {o.paper.includes("L") && (
                <Button asChild>
                  <a href={src} download={"印刷" + (i + 1) + ".jpg"}>
                    JPEGを保存（{i + 1}）
                  </a>
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>
    );
  }
  return (
    <div className="split">
      <section>
        <h2>印刷設定</h2>
        <fieldset disabled={busy} className="stack" onChange={() => show([])}>
          <div className="row">
            <label>
              種類
              <select
                value={o.kind}
                onChange={(e) =>
                  set({ ...o, kind: e.target.value, paper: "A4" })
                }
              >
                {["シール", "タグ", "商品一覧", "メニュー"].map((v) => (
                  <option key={v} value={v}>
                    {v === "シール"
                      ? "横長（シール）"
                      : v === "タグ"
                        ? "縦長（タグ）"
                        : v}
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
          {!catalog && o.kind !== "メニュー" && (
            <fieldset className="min-w-0">
              <legend className="mb-2 font-bold">デザイン</legend>
              <div className="design-options">
                {["シンプル", "スーパー風", "セレクトショップ風", "ナチュラル"].map((design) => (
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
                    <DesignSample design={design} portrait={o.kind === "タグ"} />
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
                  value={o.size}
                  onChange={(e) => set({ ...o, size: e.target.value })}
                >
                  {Object.entries(presets).map(([size, n]) => (
                    <option key={size} value={size}>
                      {size}（{o.kind === "タグ" ? n : 2 * n}×
                      {o.kind === "タグ" ? 2 * n : n}mm）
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
          {!catalog && o.kind !== "メニュー" && o.size === "カスタム" && (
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
          {!catalog && (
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
          <h2>印刷する商品</h2>
          <div className="between">
            <p>{products.length ? (
              selectedCount + "商品を選択中" +
              (!catalog && selected.length ? "・" + selected.length + "枚" : "")
            ) : "先に商品を登録してください。"}</p>
            <Button type="button" variant="outline" disabled={!products.length}
              onClick={() => {
                const dialog = picker.current;
                if (!dialog || dialog.open) return;
                dialog.showModal();
                // Safari may choose a different autofocus target. Reinforce
                // the static anchor without focusing a form control.
                dialog.querySelector<HTMLElement>(".print-picker-controls")?.focus({ preventScroll: true });
              }}>
              変更
            </Button>
          </div>
        </fieldset>
        <Button
          disabled={!selected.length || busy}
          onClick={async () => {
            wait(true);
            try {
              const preview = await pages(selected, o);
              setPrintFile(
                appleStandalone
                  ? new File([await pdf(preview, o.paper)], "印刷.pdf", {
                      type: "application/pdf",
                    })
                  : undefined,
              );
              show(preview);
              scrollToPageTop();
            } catch (e) {
              fail(e);
            } finally {
              wait(false);
            }
          }}
        >
          {busy ? "作成中…" : "プレビューを作成（" + selected.length + "点）"}
        </Button>
      </section>
      <PrintProductPicker
        dialog={picker}
        products={products}
        counts={counts}
        catalog={catalog}
        update={(change) => {
          count(change);
          show([]);
        }}
      />
    </div>
  );
}

const sample = {
  id: "P1234567890ABCDEF",
  name: "手作りポーチ",
  price: 1500,
  taxRate: 10,
} as const;

function DesignSample({ design, portrait }: { design: string; portrait: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = portrait ? 240 : 480;
  const height = portrait ? 480 : 240;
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
        const pixelsPerMm = 8;
        ctx.scale(pixelsPerMm, pixelsPerMm);
        drawLabel(ctx, sample, qr, width / pixelsPerMm, height / pixelsPerMm, true, true, design);
        ctx.restore();
      })
      .catch(fail);
    return () => {
      cancelled = true;
    };
  }, [design, width, height]);
  return <canvas ref={canvas} width={width} height={height} aria-hidden="true" />;
}
