import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {findBackControl} from "../lib/back-gesture";
import {slideDetailDialog} from "../lib/detail-transition";
import { useLayoutEffect, useRef, useState } from "react";
import type { DetailLink } from "./insight-panel";
import type { DetailData } from "../lib/insights";
import { productPrice } from "../lib/store";
import { SaleRows } from "./reports";

export function HelpDetail({
  link,
  read,
  close,
}: {
  link: DetailLink;
  read: (link: DetailLink) => Promise<DetailData>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closing=useRef(false);
  useSurfaceBackSwipe(true,()=>dialog.current,surface=>findBackControl(surface,".help-detail-head > button"),true);
  function closeButton(){
    const node=dialog.current;
    if(!node?.open||closing.current)return;
    closing.current=true;
    slideDetailDialog(node,"back",close);
  }
  const [result, setResult] = useState<DetailData | null>();
  const initial = useRef({ read, close });
  const target = link.target;
  const title =
    target.kind === "product"
      ? "商品詳細"
      : target.refundId
        ? "返品明細"
        : "取引明細";
  useLayoutEffect(() => {
    const node = dialog.current!;
    const { read, close } = initial.current;
    let live = true;
    // Keep the same URL. No shop, transaction or product identifiers in history.
    const key = crypto.randomUUID();
    history.pushState({ ...history.state, helpDetail: key }, "", location.href);
    node.showModal();
    closing.current=false;
    slideDetailDialog(node,"forward");
    const back = () => {
      if (history.state?.helpDetail !== key) close();
    };
    window.addEventListener("popstate", back);
    void read(link).then(
      (value) => {
        if (live) setResult(value);
      },
      () => {
        if (live) setResult(null);
      },
    );
    return () => {
      live = false;
      window.removeEventListener("popstate", back);
      for(const animation of node.getAnimations())animation.cancel();
      node.close();
      if (history.state?.helpDetail === key) history.back();
    };
  }, [link]);
  useLayoutEffect(() => {
    const row = dialog.current?.querySelector("[data-focused-refund]");
    row?.scrollIntoView({ block: "center" });
  }, [result]);
  return (
    <dialog
      className="help-detail"
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        closeButton();
      }}
    >
      <div className="help-detail-head">
        <button onClick={closeButton} type="button">
          ← チャットに戻る
        </button>
        <strong>{title}</strong>
      </div>
      <div className="help-detail-body">
        {result === undefined ? (
          <p role="status">店舗と権限を確認中…</p>
        ) : result === null ? (
          <p role="alert">
            明細を開けません。店舗の同期と権限を確認して、もう一度質問してください。
          </p>
        ) : "product" in result ? (
          <div>
            <h2>{result.product.name}</h2>
            <dl>
              {[
                [
                  "価格",
                  productPrice(result.product.price, result.product.taxRate),
                ],
                [
                  "在庫",
                  result.product.stock === null
                    ? "管理対象外"
                    : result.product.stock + "個",
                ],
                ["カテゴリ", result.product.category || "未設定"],
                ["商品コード", result.product.id],
                ["バーコード", result.product.scanCode || "未登録"],
              ].map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <SaleRows
            preview
            sales={[result.sale]}
            items={result.items}
            refundId={result.refundId}
          />
        )}
      </div>
    </dialog>
  );
}
