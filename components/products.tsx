import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Package, Plus, Copy, Trash2, ChevronRight } from "lucide-react";
import QR from "qrcode";
import { blank, db, remove, save, type Product } from "../lib/db";
import { notify, fail, yen } from "../lib/store";
import { importRows, productRows, exportRows } from "../lib/csv";
import { Button } from "./button";
export function Thumb({ id }: { id: string }) {
  const img = useLiveQuery(() => db.productImages.get(id), [id]);
  return img ? (
    <img alt="" className="thumb" src={img.src} />
  ) : (
    <Package className="thumb p-4" />
  );
}
export function List({
  products,
  select,
}: {
  products: Product[];
  select: (p: Product) => void;
}) {
  const [query, set] = useState("");
  return (
    <>
      <input
        placeholder="商品名・カテゴリー・JANで検索"
        type="search"
        value={query}
        onChange={(e) => set(e.target.value)}
      />
      {products
        .filter((p) =>
          [p.name, p.category, p.jan, p.id]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map((p) => (
          <button
            className="line text-left"
            key={p.id}
            onClick={() => select(p)}
          >
            <Thumb id={p.id} />
            <div className="flex-1">
              <b>{p.name}</b>
              <p>
                {p.category}{" "}
                {p.stock === null ? "在庫管理なし" : "在庫 " + p.stock}
              </p>
            </div>
            <b>{yen(p.price)}</b>
            <ChevronRight size={16} />
          </button>
        ))}
      {!products.length && (
        <p>「商品を登録」から最初の商品を追加しましょう。</p>
      )}
    </>
  );
}
async function resize(file: File) {
  const img = await createImageBitmap(file);
  const c = document.createElement("canvas"),
    scale = Math.min(1, 960 / Math.max(img.width, img.height));
  c.width = img.width * scale;
  c.height = img.height * scale;
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c.toDataURL("image/jpeg", 0.85);
}
export function Products({ products }: { products: Product[] }) {
  const [draft, set] = useState<Product>(),
    [edit, editing] = useState(false),
    [src, image] = useState(""),
    [busy, wait] = useState(false),
    [qr, code] = useState("");
  async function open(p: Product, existing = false, photo = "") {
    image(existing ? ((await db.productImages.get(p.id))?.src ?? "") : photo);
    code(await QR.toDataURL(p.id, { margin: 4, scale: 6 }));
    set(p);
    editing(existing);
    window.scrollTo(0, 0);
  }
  if (!draft)
    return (
      <section>
        <Button onClick={() => open(blank())}>
          <Plus />
          商品を登録
        </Button>
        <List products={products} select={(p) => open(p, true)} />
        <details>
          <summary>CSV 入出力</summary>
          <p>
            商品名,価格,在庫,カテゴリー,JAN,ID（UTF-8）
            <br />
            在庫の空欄は管理なし。同じIDは上書きします。
          </p>
          <input
            aria-label="CSV取込"
            type="file"
            accept=".csv"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f && confirm("同じIDの商品を上書きして取り込みますか？"))
                try {
                  await importRows(await f.text());
                  notify("取り込みました");
                } catch (e) {
                  fail(e);
                }
            }}
          />
          <Button
            variant="ghost"
            disabled={!products.length}
            onClick={() => exportRows(productRows(products), "商品")}
          >
            商品CSVを保存
          </Button>
        </details>
      </section>
    );
  const p = draft;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        try {
          const f = new FormData(e.currentTarget);
          await save(
            {
              ...p,
              name: String(f.get("name")),
              price: Number(f.get("price")),
              stock: p.stock === null ? null : Number(f.get("stock")),
            },
            edit,
            src,
          );
          set(undefined);
          notify("商品を保存しました");
        } catch (e) {
          fail(e);
        } finally {
          wait(false);
        }
      }}
      key={p.id}
    >
      <section>
        <div className="between">
          <h2>{edit ? "商品を編集" : "新規商品"}</h2>
          <Button type="button" variant="ghost" onClick={() => set(undefined)}>
            閉じる
          </Button>
        </div>
        <label>
          商品名
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={p.name}
            placeholder="例：手作りクッキー"
          />
        </label>
        <div className="row">
          <label>
            価格（円）
            <input
              name="price"
              required
              inputMode="numeric"
              pattern="[0-9]{1,8}"
              placeholder="0"
              defaultValue={edit || p.price ? p.price : ""}
            />
          </label>
          <label>
            在庫数
            <input
              name="stock"
              required
              disabled={p.stock === null}
              inputMode="numeric"
              pattern="[0-9]{1,8}"
              defaultValue={p.stock ?? 1}
            />
          </label>
        </div>
        <label>
          <input
            type="checkbox"
            checked={p.stock === null}
            onChange={(e) => set({ ...p, stock: e.target.checked ? null : 1 })}
          />{" "}
          在庫を管理しない
        </label>
        <Button disabled={busy}>保存する</Button>
        <label>
          カテゴリー
          <input
            list="categories"
            value={p.category}
            onChange={(e) => set({ ...p, category: e.target.value })}
          />
        </label>
        <datalist id="categories">
          {Array.from(new Set(products.map((x) => x.category))).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </datalist>
        <label>
          JAN・バーコード
          <input
            inputMode="numeric"
            pattern="[0-9]{8,14}"
            value={p.jan}
            onChange={(e) => set({ ...p, jan: e.target.value })}
          />
        </label>
        <label>
          商品写真
          <input
            type="file"
            accept="image/*"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                wait(true);
                try {
                  image(await resize(f));
                } catch {
                  notify("写真を読み込めません");
                } finally {
                  wait(false);
                }
              }
            }}
          />
        </label>
        {src && (
          <button type="button" onClick={() => image("")}>
            <img className="thumb" src={src} alt="商品写真" />
            写真を外す
          </button>
        )}
        <div className="row">
          <img style={{ maxWidth: 124 }} src={qr} alt="商品QR" />
          <small>{p.id}</small>
        </div>
        {edit && (
          <div className="row">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                open({ ...p, ...stampCopy(), jan: "" }, false, src)
              }
            >
              <Copy />
              複製
            </Button>
            <Button
              className="danger"
              variant="ghost"
              type="button"
              onClick={() => {
                if (confirm("削除しますか？"))
                  remove(p.id)
                    .then(() => set(undefined))
                    .catch(fail);
              }}
            >
              <Trash2 />
              削除
            </Button>
          </div>
        )}
      </section>
    </form>
  );
}
function stampCopy() {
  const { id, createdAt, updatedAt } = blank();
  return { id, createdAt, updatedAt };
}
