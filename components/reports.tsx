import { discountYen } from "../lib/checkout-discounts";
import {StoreInfoScreen} from "./store-info-screen";
import {detailTransition} from "../lib/detail-transition";
import { ReceiptIssuance, type ReceiptRequest } from "./receipt-preview";
import { captureReceiptScope } from "../lib/receipts";
import { LegalLinks } from "./legal-links";
import { MessageCircle } from "lucide-react";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { startLoading, withLoading } from "../lib/loading";
import { UpdateSettings } from "./app-update";
import { Sharing } from "./sharing";
import { RefundSignPreview } from "./refund-sign-preview";
import { SaleReturn } from "./sale-return";
import { sharedDestination, currentShopId } from "../lib/shops";
import {
  activeRefunds,
  refundMovements,
  refundTotal,
  returnedQuantity,
} from "../lib/refunds";
import { remoteId, useShared } from "../lib/shared";
import release from "../version.json";
import { BackHeading } from "./back-heading";
import { SoundSettings } from "./sound-settings";
import { ThemeSettings } from "./theme-settings";
import { PaymentQrSettings } from "./payment-qr";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { scrollToPageTop } from "../lib/scroll";
import { db, type Sale, type Item } from "../lib/db";
import { backupDevice, restoreDevice } from "../lib/backup";
import {
  cancelRefund,
  cancel,
  day,
  summarize,
  includedTax,
} from "../lib/sales";
import {
  download,
  fail,
  notify,
  usePOS,
  productPrice,
  yen,
} from "../lib/store";
import { BookOpen, ChevronRight, Wallet } from "lucide-react";
import { CashClosing } from "./cash-closing";
import { SalesExport } from "./sales-export";
import { isStorageQuotaError } from "../lib/device-storage";
import { SharedStorageUsage, canSeeSharedStorageUsage } from "./shared-storage-usage";
import { Button } from "./button";
export function Reports() {
  const [showAll, setShowAll] = useState(false);
  const [cashScreen, setCashScreen] = useState(false);
  const canCloseCash = useShared((s) => !remoteId || (s.active?.role === "owner" && s.account?.cashClosing));
  const cashSessions = useLiveQuery(() => db.cashSessions.orderBy("openedAt").reverse().toArray());
  const [mode, set] = useState("日別");
  const result = useLiveQuery(() =>
    db.transaction("r", db.sales, db.saleItems, async () => ({
      currentDay: day(Date.now()),
      sales: await db.sales.orderBy("createdAt").reverse().toArray(),
      items: await db.saleItems.toArray(),
    })),
  );
  if (!result) return null;
  const { sales, items } = result;
  function navigate(all: boolean) {
    setShowAll(all);
    scrollToPageTop();
  }
  if (cashScreen && canCloseCash)
    return <CashClosing onBack={() => { setCashScreen(false); scrollToPageTop(); }} />;
  if (showAll)
    return (
      <section>
        <BackHeading title="売上履歴一覧" onBack={() => navigate(false)} />
        <Paginated items={sales} label="売上履歴" render={(page) => <SaleRows sales={page} items={items} />} />
      </section>
    );
  const today = sales.filter(
    (s) => !s.void && day(s.createdAt) === result.currentDay,
  );
  const returns = refundMovements(sales, items);
  return (
    <div className="split">
      <section>
        <h2>本日の売上</h2>
        <div className="between">
          <strong className="total">
            {yen(
              today.reduce((a, b) => a + b.total, 0) -
                returns
                  .filter(
                    (entry) =>
                      (entry.returnDate ?? day(entry.time)) ===
                      result.currentDay,
                  )
                  .reduce((sum, entry) => sum + entry.total, 0),
            )}
          </strong>
          {today.length} 件
        </div>
        {canCloseCash && <Button variant="outline" className="w-full justify-between" onClick={() => void detailTransition("forward",()=>{setCashScreen(true);scrollToPageTop();})}>
          <span className="flex items-center gap-2"><Wallet aria-hidden="true" />レジ締め</span>
          <span className="flex items-center gap-2 text-sm font-normal">{cashSessions?.some((entry) => !entry.close) ? "営業中" : cashSessions?.[0]?.close && day(cashSessions[0].close.at) === result.currentDay ? "締め済み" : "未実施"}<ChevronRight aria-hidden="true" /></span>
        </Button>}
        <select
          aria-label="集計方法"
          value={mode}
          onChange={(e) => set(e.target.value)}
        >
          {["日別", "月別", "商品別", "支払い別", "税率別"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <Paginated key={mode} items={summarize(sales, items, mode)} label="売上集計" render={(page) => page.map((r, i) => (
          <div key={i} className="line">
            <b className="flex-1">{r.label}</b>
            <small>{r.count} 点</small>
            <b>{yen(r.value)}</b>
          </div>
        ))} />
      </section>
      <section>
        <h2>税率別売上（取消を除く全期間）</h2>
        {[0, 1, 8, 10].map((rate) => {
          const active = new Set(sales.filter((s) => !s.void).map((s) => s.id));
          const total =
            items
              .filter((i) => active.has(i.saleId) && (i.taxRate ?? 0) === rate)
              .reduce((sum, i) => sum + i.net, 0) -
            returns
              .flatMap((entry) => entry.items)
              .filter((item) => (item.taxRate ?? 0) === rate)
              .reduce((sum, item) => sum + item.net, 0);
          return (
            <div className="line" key={rate}>
              <span>{rate ? rate + "％" : "税設定なし"}</span>
              <b>{yen(total)}</b>
              <small>内税 {yen(includedTax(total, rate))}</small>
            </div>
          );
        })}
      </section>
      <section>
        <h2>売上履歴</h2>
        <SaleRows sales={sales.slice(0, 5)} items={items} />
        {sales.length > 5 && (
          <Button variant="outline" onClick={() => void detailTransition("forward",()=>navigate(true))}>
            すべて見る（{sales.length}件）
          </Button>
        )}
      </section>
      <SalesExport sales={sales} items={items} today={result.currentDay} />
    </div>
  );
}
export function SaleRows({ sales, items, preview=false, refundId }: { sales: Sale[]; items: Item[]; preview?: boolean; refundId?:string }) {
  const [returnId, setReturnId] = useState<string>();
  const [receiptRequest,setReceiptRequest]=useState<ReceiptRequest>();
  const receiptAvailable=useShared(s=>!preview && (!remoteId||Boolean(s.account?.receipts&&!s.offline&&!s.error&&s.active?.role!=="cashier")));
  const canCancel = useShared((s) => !preview && (!remoteId || s.active?.role === "owner"));
  const canViewInternalNotes = useShared(s => !preview && (!remoteId || Boolean(s.active && s.active.role !== "cashier" && !s.offline && !s.error && s.account?.stores.some(store => store.id === remoteId && store.role === s.active?.role))));
  const canReturn = !preview && (remoteId ? canCancel : !sharedDestination(currentShopId));
  const lines = new Map<string, Item[]>();
  for (const item of items) {
    const group = lines.get(item.saleId);
    if (group) group.push(item);
    else lines.set(item.saleId, [item]);
  }
  return (
    <>
      {receiptRequest&&<ReceiptIssuance key={receiptRequest.saleId} request={receiptRequest} onClose={()=>setReceiptRequest(undefined)}/>}
      {!sales.length && <p>会計を完了すると履歴が表示されます。</p>}
      {sales.map((s) => {
        const items = lines.get(s.id) ?? [];
        const hasRefunds = activeRefunds(s).length > 0;
        const hasRemaining = items.some(
          (item) => returnedQuantity(s, item.id) < item.quantity,
        );
        return (
          <details key={s.id} open={preview || undefined}>
            <summary>
              {new Date(s.createdAt).toLocaleString("ja-JP")}　{yen(s.total)}{" "}
              {s.void
                ? "取消済み"
                : hasRefunds
                  ? hasRemaining
                    ? "一部返品済み"
                    : "返品済み"
                  : ""}
            </summary>
            <Paginated items={items} label="会計明細" render={(page) => page.map((l) => (
              <div key={l.id} className="line">
                <div>{l.name} × {l.quantity}{l.adHoc&&<small className="muted">（未登録商品）</small>}{l.lineDiscount&&<small className="block muted">商品値引き {l.lineDiscount.mode==="percent"?l.lineDiscount.value+"%・":""}−{yen(discountYen(l.price*l.quantity,l.lineDiscount))}</small>}</div>
                <div className="text-right"><b>{productPrice(l.price, l.taxRate)} / 点</b>{s.cartDiscount&&<small className="block">お会計時 {yen(l.net)}</small>}</div>
              </div>
            ))} />
            <p>
              {s.method} ・ 値引き {yen(s.discount)} ・ 預かり {yen(s.paid)}
            </p>
            {s.cartDiscount&&<small>会計全体の値引き：{s.cartDiscount.mode==="percent"?s.cartDiscount.value+"%":yen(s.cartDiscount.value)}</small>}
            {!preview && s.cashier && <p>担当 {s.cashier}</p>}
            {canViewInternalNotes && s.memo && <div className="whitespace-pre-wrap break-words"><b>会計メモ</b><p>{s.memo}</p></div>}
            {canViewInternalNotes && s.discountReason && <div className="whitespace-pre-wrap break-words"><b>値引き理由</b><p>{s.discountReason}</p></div>}
            {s.offlineSyncedAt !== undefined && (
              <p>オフライン会計 ・ 同期 {new Date(s.offlineSyncedAt).toLocaleString("ja-JP")}。締め済みの履歴には後から反映されないため、必要に応じて現金残高を確認してください。</p>
            )}
            {!!s.offlineStockReview && <p role="alert">在庫差異 {s.offlineStockReview} 点：実在庫を確認してください。</p>}
            {!!s.refunds?.length && (
              <div>
                <h3>返品履歴</h3>
                <Paginated items={refundId ? (s.refunds ?? []).filter(r=>r.id===refundId) : s.refunds ?? []} label="返品履歴" render={(page) => page.map((refund) => (
                  <div
                    key={refund.id}
                    data-focused-refund={refundId===refund.id ? "" : undefined}
                    className="border-b border-[var(--line)] py-3"
                  >
                    <div className="between">
                      <span>
                        返品日{" "}
                        {(
                          refund.returnDate ?? day(refund.createdAt)
                        ).replaceAll("-", "/")}
                      </span>
                      <b
                        className={
                          refund.cancelledAt !== undefined ? "line-through" : ""
                        }
                      >
                        返金 {yen(refundTotal(refund))}
                      </b>
                    </div>
                    <small>
                      登録 {new Date(refund.createdAt).toLocaleString("ja-JP")}
                    </small>
                    <Paginated items={refund.lines} label="返品明細" render={(page) => page.map((line) => (
                      <div key={line.itemId}>
                        {items.find((item) => item.id === line.itemId)?.name} ×{" "}
                        {line.quantity}
                      </div>
                    ))} />
                    {refund.signed && canReturn && <RefundSignPreview saleId={s.id} refundId={refund.id}/>}
                    {refund.cancelledAt !== undefined ? (
                      <p>
                        返品取消済み　
                        {new Date(refund.cancelledAt).toLocaleString("ja-JP")}
                      </p>
                    ) : (
                      <>
                        <small>
                          {refund.restock &&
                          refund.lines.some((line) =>
                            items.some(
                              (item) => item.id === line.itemId && item.tracked,
                            ),
                          )
                            ? "在庫に戻しました"
                            : "在庫の変更なし"}
                        </small>
                        {canReturn && !s.void && returnId !== s.id && (
                          <Button
                            variant="ghost"
                            className="danger block"
                            onClick={async () => {
                              const amount = yen(refundTotal(refund));
                              if (
                                !await confirmAction(
                                  amount +
                                    "の返品を取り消しますか？\n売上と返品可能数を戻し、返品時に戻した在庫を減らします。\n返金済みの場合は、お客様から代金を受け取ってください。",
                                )
                              )
                                return;
                              void withLoading("返品を取り消し中…", () =>
                                cancelRefund(s.id, refund.id),
                              )
                                .then(() => notify("返品を取り消しました"))
                                .catch(fail);
                            }}
                          >
                            返品を取り消す
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                ))} />
              </div>
            )}
            {receiptAvailable&&!s.void&&!hasRefunds&&items.length>0&&<Button variant="outline" onClick={()=>{try{setReceiptRequest({saleId:s.id,scope:captureReceiptScope()});}catch(e){fail(e);}}}>領収書を発行・再発行</Button>}
            {receiptAvailable&&(s.void||hasRefunds)&&<small>取消・返品済みのため領収書は発行できません。</small>}
            {canReturn &&
              !s.void &&
              hasRemaining &&
              (returnId === s.id ? (
                <SaleReturn
                  sale={s}
                  items={items}
                  close={() => setReturnId(undefined)}
                />
              ) : (
                <Button variant="outline" onClick={() => setReturnId(s.id)}>
                  商品を返品
                </Button>
              ))}
            {canCancel && !s.void && !hasRefunds && returnId !== s.id && (
              <Button
                className="danger"
                variant="ghost"
                onClick={async () => {
                  if (
                    await confirmAction(
                      "会計を取り消し、在庫を戻しますか？ 削除済みの商品は、同名の商品がない場合に再登録されます。",
                    )
                  )
                    withLoading("会計を取り消し中…", () => cancel(s.id))
                      .then(() => notify("取り消しました"))
                      .catch(fail);
                }}
              >
                会計取消
              </Button>
            )}
          </details>
        );
      })}
    </>
  );
}

export function Preferences({ preview = false, onHelp }: { preview?: boolean; onHelp?: () => void }) {
  const admin = useShared((s) => !remoteId || s.active?.role === "owner");
  const [backupBusy, setBackupBusy] = useState(false);
  const [storeInfoOpen,setStoreInfoOpen]=useState(false);
  const profileReady=useShared(s=>!remoteId||Boolean(s.account?.storeProfiles&&!s.offline&&!s.error));
  const hasSharedUsage = useShared(s=>canSeeSharedStorageUsage(s.account));
  if(storeInfoOpen&&admin&&!preview)return <StoreInfoScreen onBack={()=>setStoreInfoOpen(false)}/>;
  return (
    <div className="split settings-groups">
      <div className="settings-group" role="group" aria-label="店舗・アカウント">
        <h2 className="settings-group-title">店舗・アカウント</h2>
        {admin&&<section><h2>店舗情報</h2><p>住所・電話番号などを登録できます。</p><Button variant="outline" disabled={preview||!profileReady} onClick={()=>void detailTransition("forward",()=>setStoreInfoOpen(true))}>店舗情報を編集する<ChevronRight size={18}/></Button>{!profileReady&&<small>共有店舗に再接続してください。</small>}</section>}
        <Sharing />
      </div>
      {admin && (
        <div className="settings-group" role="group" aria-label="レジ設定">
          <h2 className="settings-group-title">レジ設定</h2>
          <PaymentQrSettings />
        </div>
      )}
      <div className="settings-group" role="group" aria-label="端末・画面">
        <h2 className="settings-group-title">端末・画面</h2>
        <ThemeSettings />
        <SoundSettings />
      </div>
      {(!remoteId || hasSharedUsage) && <div className="settings-group" role="group" aria-label="データ管理">
        <h2 className="settings-group-title">データ管理</h2>
        <SharedStorageUsage preview={preview} />
        {!remoteId && (
          <section>
            <h2>バックアップ</h2>
            <p>端末内の全店舗が対象です。共有店舗は含みません。受領サイン画像も含まれます。保存ファイルの取り扱いにご注意ください。</p>
            <Button
              disabled={backupBusy}
              onClick={() => {
                setBackupBusy(true);
                void withLoading("バックアップを作成中…", backupDevice)
                  .then((data) =>
                    download(
                      new Blob([data], { type: "application/json" }),
                      "POS-全店舗-" + day(Date.now()) + ".json",
                    ),
                  )
                  .catch(fail)
                  .finally(() => setBackupBusy(false));
              }}
            >
              全データを保存
            </Button>
            <label>
              ファイルから復元
              <input
                type="file"
                accept=".json"
                disabled={backupBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setBackupBusy(true);
                  const stop = startLoading("バックアップを復元中…");
                  try {
                    const result = await restoreDevice(await file.text(), (all) =>
                      confirmAction(
                        all
                          ? "このPOSの全店舗とカートを置き換えます。他のタブを閉じてから復元してください。"
                          : "単一店舗のバックアップです。選択中の店舗のデータとカートを置き換えますか？",
                      ),
                    );
                    if (result === "device") window.location.reload();
                    else if (result) {
                      usePOS.setState({ cart: [], id: "", discount: "", discountMode:"yen", notes:undefined });
                      notify("復元しました");
                    }
                  } catch (error) {
                    if(isStorageQuotaError(error)) fail(error);
                    else notify("復元できません。形式・バージョン・空き容量を確認してください");
                  } finally {
                    stop();
                    setBackupBusy(false);
                  }
                }}
              />
            </label>
          </section>
        )}
      </div>}
      <div className="settings-group" role="group" aria-label="サポート・情報">
        <h2 className="settings-group-title">サポート・情報</h2>
        <section aria-label="サポート">
          <h2>サポート</h2>
          <a className="settings-manual-entry" href="/manual">
            <BookOpen aria-hidden="true" size={22} /><span><b>操作マニュアル</b><small>「ぽす」の使い方を調べる</small></span><ChevronRight aria-hidden="true" size={18} />
          </a>
          <a className="settings-manual-entry" href="/help" onClick={onHelp ? (event) => { event.preventDefault(); onHelp(); } : undefined}><MessageCircle aria-hidden="true" size={22}/><span><b>AIチャット</b><small>使い方・店舗データを質問する</small></span><ChevronRight aria-hidden="true" size={18}/></a>
        </section>
        <section>
          <h2>お問い合わせ・運営</h2>
          <div className="settings-links">
            <LegalLinks />
            <a
              href="https://neglegere.com/contact"
              target="_blank"
              rel="noopener noreferrer"
            >
              お問い合わせ
            </a>
            <a
              href="https://festive-yonath-a04e1e.netlify.app/"
              target="_blank"
              rel="noopener noreferrer"
            >
              運営
            </a>
          </div>
        </section>
        <footer className="col-span-full py-3 text-center">
          <p>neglegere POS</p>
          <small>バージョン {release.version} <span className="settings-beta-badge">ベータ版</span></small>
          <p className="settings-beta-note">開発中のため、予期しない不具合が発生する場合があります。</p>
          <UpdateSettings />
        </footer>
      </div>
    </div>
  );
}
