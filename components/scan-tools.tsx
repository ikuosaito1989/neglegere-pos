import { formatProductNumber } from "../lib/product-number";
import { useLiveQuery } from "dexie-react-hooks";
import { Image as Photo, Zap, ZapOff, TriangleAlert, ChevronRight } from "lucide-react";
import { db, type Product } from "../lib/db";
import { productPrice } from "../lib/store";

export {toggleLight,readCodePhoto,fromPhoto} from "../lib/capture";

export function ScanTools({
  lit,
  onLight,
  onFile,
}: {
  lit: boolean;
  onLight: () => void;
  onFile: (file: File) => void;
}) {
  return (
    <div className="scanTools">
      <label aria-label="写真から読み取る">
        <Photo fill="black" color="white" size={30} />
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onFile(file);
          }}
        />
      </label>
      <button type="button" aria-label="ライト" aria-pressed={lit} onClick={onLight}>
        {lit ? <Zap fill="currentColor" /> : <ZapOff />}
      </button>
    </div>
  );
}

export function ScanSheet({
  detail,
  editOutOfStock,
  createUnregistered,
  confirm,
  close,
}: {
  detail: string | Product;
  editOutOfStock?: (p: Product) => void;
  createUnregistered?: () => void;
  confirm: (product: Product) => void;
  close: () => void;
}) {
  const productId = typeof detail === "string" ? undefined : detail.id;
  const image = useLiveQuery(
    () => (productId ? db.productImages.get(productId) : undefined),
    [productId],
  );
  return (
    <div className="scanBackdrop">
      <div
        className="scanSheet"
        role="dialog"
        aria-modal="true"
        aria-label="スキャン結果"
      >
        {typeof detail !== "string" ? (
          <>
            {image && image.id === productId && (
              <img
                className="scanProductImage"
                src={image.src}
                alt={detail.name + "の商品画像"}
              />
            )}
            {detail.productNumber !== undefined && <small className="scanProductNumber">No.{formatProductNumber(detail.productNumber)}</small>}
            <h2>{detail.name}</h2>
            <strong className="text-3xl">{productPrice(detail.price, detail.taxRate)}</strong>
            {detail.stock !== null && <p>在庫 {detail.stock} 点</p>}
            {detail.stock === 0 ? (
              editOutOfStock && <button onClick={() => editOutOfStock(detail)}>商品を編集</button>
            ) : (
              <button onClick={() => confirm(detail)}>カートに入れる</button>
            )}
          </>
        ) : detail === "busy" ? (
          <h2>写真を確認中…</h2>
        ) : (
          <>
            <TriangleAlert size={62} color="var(--warning)" strokeWidth={1.4} />
            <h2>{detail}</h2>
            <p>別のコードで再度お試しください</p>
          </>
        )}
        <button data-back onClick={close}>
          {typeof detail === "string" ? "閉じる" : "キャンセル"}
        </button>
        {detail === "未登録の商品コードです" && createUnregistered && (
          <button type="button" className="scanRegisterHelp" onClick={createUnregistered}>
            商品を登録し忘れていませんか？ <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
