import { useState } from "react";
import { Button } from "./button";
import { defaults, pages, pdf, sizes, type Options } from "../lib/print";
import { download, fail, yen } from "../lib/store";
import type { Product } from "../lib/db";
export function Print({ products }: { products: Product[] }) {
  const [o, set] = useState(defaults),
    [counts, count] = useState<Record<string, number>>({}),
    [images, show] = useState<string[]>([]),
    [busy, wait] = useState(false);
  const selected = products.flatMap((p) =>
    Array(Math.min(500, Math.max(0, Math.floor(counts[p.id] || 0)))).fill(p),
  );
  const [w, h] = sizes[o.paper];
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
                {["シール", "タグ", "メニュー"].map((v) => (
                  <option key={v}>{v}</option>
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
                  .filter((k) => k !== "A3" || o.kind === "メニュー")
                  .map((v) => (
                    <option key={v} value={v}>
                      {v}
                      {v.includes("L") ? "判 JPEG" : " PDF"}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="row">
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
            <label>
              余白（mm）
              <input
                type="number"
                min={0}
                max={20}
                value={o.margin}
                onChange={(e) =>
                  set({
                    ...o,
                    margin: Math.min(20, Math.max(0, +e.target.value)),
                  })
                }
              />
            </label>
          </div>
          <div className="row">
            {(["name", "price", "photo"] as const).map((k, i) =>
              k === "photo" && o.kind === "シール" ? null : (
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
          <h2>商品と枚数</h2>
          {products.length > 0 && (
            <div className="row">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  count(
                    Object.fromEntries(
                      products.map((p) => [p.id, counts[p.id] || 1]),
                    ),
                  );
                  show([]);
                }}
              >
                全選択
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  count({});
                  show([]);
                }}
              >
                すべて解除
              </Button>
            </div>
          )}
          {!products.length && <p>先に商品を登録してください。</p>}
          {products.map((p) => (
            <div className="between" key={p.id}>
              <label className="flex-1">
                <input
                  type="checkbox"
                  checked={!!counts[p.id]}
                  onChange={(e) =>
                    count({ ...counts, [p.id]: +e.target.checked })
                  }
                />{" "}
                {p.name} <small>{yen(p.price)}</small>
              </label>
              <div className="w-20">
                <input
                  aria-label={p.name + "の枚数"}
                  type="number"
                  min={0}
                  max={500}
                  value={counts[p.id] || ""}
                  placeholder="0"
                  onChange={(e) =>
                    count({
                      ...counts,
                      [p.id]: Math.min(
                        500,
                        Math.max(0, Math.floor(+e.target.value)),
                      ),
                    })
                  }
                />
              </div>
              枚
            </div>
          ))}
        </fieldset>
        <Button
          disabled={!selected.length || busy}
          onClick={async () => {
            wait(true);
            try {
              show(await pages(selected, o));
              setTimeout(
                () => document.querySelector("#preview")?.scrollIntoView(),
                80,
              );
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
      <section id="preview">
        <h2>印刷プレビュー</h2>
        <p>
          {w} × {h} mm ・ 印刷倍率は100%に設定してください
        </p>
        {!!images.length && (
          <>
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
              <Button variant="outline" onClick={() => window.print()}>
                直接印刷
              </Button>
            </div>
            <style>
              {"@media print{@page{size:" +
                w +
                "mm " +
                h +
                "mm;margin:0}body *{visibility:hidden}#sheets,#sheets img{visibility:visible}#sheets{position:absolute;inset:0;width:" +
                w +
                "mm}#sheets img{break-after:page;width:100%;height:" +
                h +
                "mm}#sheets a{display:none}nav,header,main h1,.split>section:first-child{display:none}}"}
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
          </>
        )}
      </section>
    </div>
  );
}
