import {useProductImagePriority} from "./use-product-image-priority";
import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import {SkeletonImage,SkeletonBlock} from "./skeleton";
import { formatProductNumber } from "../lib/product-number";
import {useState} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Package, Image as Photo, Zap, ZapOff, TriangleAlert, ChevronRight } from "lucide-react";
import {remoteId,useShared} from "../lib/shared";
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

function ScanProductPicture({src,name}:{src:string;name:string}){
  const [failed,fail]=useState(false);
  return failed?<span className="scanProductImage" aria-hidden="true"><Package size={30}/></span>:<SkeletonImage className="scanProductImage" src={src} alt={name+"の商品画像"} onError={()=>fail(true)}/>;
}
export function ScanSheet({
  detail,
  editOutOfStock,
  createUnregistered,
  confirm,
  close,
  cancelBusy,
}: {
  detail: string | Product;
  editOutOfStock?: (p: Product) => void;
  createUnregistered?: () => void;
  confirm: (product: Product) => void;
  close: () => void;
  cancelBusy?: () => (()=>void);
}) {
  const productId = typeof detail === "string" ? undefined : detail.id;
  useProductImagePriority(productId?[productId]:[],Boolean(productId));
  const fetching=useShared(s=>!!s.active&&s.imageFetchStore===s.active.id&&!s.offline&&!s.error);
  const image=useLiveQuery(async()=>{if(!productId)return null;const src=(await db.productImages.get(productId))?.src;return {id:productId,src,fetching,remotePending:!src&&!!remoteId&&(await db.sharedImageRefs.get(productId))?.pending===1};},[productId,fetching]);
  return (
    <div className="scanBackdrop">
      <div
        className="scanSheet" data-sheet-panel
        role="dialog"
        aria-modal="true"
        aria-label="スキャン結果"
      >
        <BottomSheetGrip/>
        {typeof detail !== "string" ? (
          <>
            {!image||image.id!==productId||(!image.src&&image.remotePending&&(fetching||image.fetching!==fetching))?<SkeletonBlock className="scanProductImage"/>:image.src?<ScanProductPicture key={image.src} src={image.src} name={detail.name}/>:<span className="scanProductImage" aria-hidden="true"><Package size={30}/></span>}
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
        <button type="button" data-back data-sheet-dismiss onClick={event=>{
          let finish=close;
          dismissBottomSheet(event.currentTarget.closest<HTMLElement>("[data-sheet-panel]"),()=>finish(),
            detail==="busy"&&cancelBusy?()=>{finish=cancelBusy();}:undefined);
        }}>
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
