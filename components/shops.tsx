import {BottomSheetGrip} from "./bottom-sheet";

import {shopNameError,validShopName} from "../lib/shop-name";
import {markLocalGuidePending} from "../lib/first-guide-state";
import {useFormGuard} from "./unsaved-guard";
import {confirmDiscardApproval,authorizedReload} from "../lib/unsaved-drafts";
import { RequiredMark, RequiredLegend } from "./required-field";
import { assertNoActiveCart, assertNoCartDrafts, withCartWriteLock } from "../lib/cart-drafts";
import { confirmAction } from "./confirmation-dialog";
import { duplicateShop } from "../lib/duplicate-shop";
import { startLoading } from "../lib/loading";
import { useEffect, useRef, useState } from "react";
import { api, refresh, useShared, selectShared, canSwitchShared, withSharedOperation, labels, remoteId } from "../lib/shared";
import { Store, ChevronDown, Plus, Check, CloudCheck, X } from "lucide-react";
import {
  localShops,
  shops,
  sharedDestination,
  saveShop,shopGeneration,
  removeShop,
  currentShopId,
  switchShop,
  clearSharedSelection,
  type Shop,
} from "../lib/shops";
import { fail, notify, usePOS } from "../lib/store";
import { db, openShopDatabase } from "../lib/db";
import { Button } from "./button";

export function ShopSwitcher({ onHelp,onCloud }: { onHelp?: () => void;onCloud?:()=>void }) {
  const [items, setItems] = useState<Shop[]>([]);
  const [mode, setMode] = useState<"add" | "rename">();
  const [busy, setBusy] = useState(false);
  const {attach:attachShopForm,markClean:markShopFormClean,guard:guardShopForm,confirmOthers:confirmOtherForms}=useFormGuard(mode);
  const menu = useRef<HTMLDialogElement>(null);
  const cart = usePOS((s) => s.cart);
  const { account, active: shared, archived, offline, pendingCount } = useShared();
  useEffect(() => {
    function refresh() {
      setItems(localShops());
    }
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("pos:shop-profile-changed",refresh);
    return () => {window.removeEventListener("storage", refresh);window.removeEventListener("pos:shop-profile-changed",refresh);};
  }, [account, archived]);
  const active = shared ?? items.find((item) => item.id === currentShopId);
  if (!active && !archived) return null;
  async function select(id: string) {
    if (!remoteId && id === currentShopId) return;
    if (cart.length)
      return notify("会計を完了するか、カートを空にしてください");
    // Opening the form is not a store mutation. Mount it immediately so
    // a name typed into the old rename form is never lost to a late remount.
    if (id === "add") { guardShopForm(()=>setMode("add")); return; }
    const approval=await confirmDiscardApproval();
    if (!approval || !await canSwitchShared()) return;
    try {
      await withCartWriteLock(db.name, async () => {
        if (!archived) await assertNoActiveCart();
        if (!approval()) return;
        switchShop(id);
      });
    } catch (error) {
      fail(error);
    }
  }
  async function deleteShop() {
    if (!active || busy || !await canSwitchShared()) return;
    const approval=await confirmDiscardApproval();
    if(!approval)return;
    if (usePOS.getState().cart.length)
      return notify("カートを空にしてください");
    try { await assertNoCartDrafts(db); } catch (error) { fail(error); return; }
    const warning = shared
      ? "共有店舗の商品・在庫・売上・画像・決済QRがすべて削除され、スタッフはアクセスできなくなります。スタッフ本人だけが閲覧できるこの店舗のクラウドAI履歴も削除されます。事前に全員に知らせてください。この店舗を含む未使用の招待も無効になります。この端末に共有前のデータがあれば削除します。"
      : "端末内のこの店舗の商品・在庫・売上・画像・設定・決済QRがすべて削除されます。";
    if (!await confirmAction(`「${active.name}」を削除しますか？\n\n${warning}\n削除は取り消せません。`))
      return;
    setBusy(true);
    const stop = startLoading("店舗を削除中…");
    try {
      await withCartWriteLock(db.name, async () => {
      await assertNoCartDrafts(db);
      if(!approval()) return;
      if (shared) {
        await withSharedOperation(async () => {
          await assertNoCartDrafts(db);
          await api("deleteStore", { name: active.name, confirmed: true }, shared.id);
          // If a different tab staged a sale on a browser without Web Locks,
          // retain its outbox even though the remote store was deleted.
          if (await db.pendingSales.count() || await db.cartDrafts.count() || await db.pendingInventoryAdjustments.count() || await db.inventoryDrafts.count())
            throw Error("店舗は削除済みですが、未完了の会計・在庫変更は端末に保存されています");
          try {
            await db.delete();
            for (const item of shops().filter((item) => sharedDestination(item.id) === shared.id)) {
              await openShopDatabase(item.id).delete();
              removeShop(item.id);
            }
          } finally {
            // The server confirmed deletion; the database may already be
            // closed/deleted and must not be re-opened by the switch guard.
            localStorage.setItem("pos.pick", "1");
            clearSharedSelection();
            authorizedReload(true);
          }
        });
      } else {
        await db.delete();
        switchShop(removeShop(active.id));
      }
      });
    } catch (error) {
      fail(error);
      setBusy(false);
    } finally {
      stop();
    }
  }

  return (
    <>
    <div className="shop-bar">
      <div className="shop-menu">
        <button type="button" className="shop-select" aria-label={"店舗を切り替える："+(active?.name??"店舗を選択")+(shared?" ・ "+labels[shared.role]:"")} aria-haspopup="dialog" onClick={()=>menu.current?.showModal()}>
          <Store size={18} aria-hidden="true" />
          <span className="truncate">
            {active?.name ?? "店舗を選択"}
          </span>
          {shared&&<span className="shop-select-role">・ {labels[shared.role]}</span>}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <dialog data-sheet-panel ref={menu} className="shop-menu-panel" aria-label="店舗を切り替える" onClick={e=>{if(e.target===e.currentTarget)menu.current?.close();}}>
          <div className="shop-sheet-content"><BottomSheetGrip/>
          <header><h2>店舗を切り替える</h2><button type="button" data-sheet-dismiss aria-label="閉じる" onClick={()=>menu.current?.close()}><X/></button></header>
          <div className="shop-sheet-list" aria-label="店舗一覧">
          {remoteId && (offline || pendingCount > 0) ? <p>最新の店舗データの確認・保存が完了すると店舗を切り替えられます。</p> : <>
          {account && account.stores.length > 0 && (
            <>
              <small>共有店舗 · クラウド保存</small>
              {account.stores.map((s) => (
                <Button
                  key={s.id}
                  variant="ghost"
                  aria-label={s.name+" ・ "+labels[s.role]}
                  aria-current={s.id===shared?.id?"true":undefined}
                  onClick={() => {menu.current?.close();void selectShared(s.id);}}
                >
                  <Store size={21} aria-hidden="true"/><span className="shop-listed-name">{s.name}</span><small className="shop-storage-tag">{labels[s.role]}</small>{s.id===shared?.id&&<Check size={18} aria-label="選択中"/>}
                </Button>
              ))}

            </>
          )}
          {items.length>0&&<small>この端末に保存</small>}
          {items.map((item) => (
            <Button
              key={item.id}
              aria-label={item.name} aria-description="この端末に保存"
              variant="ghost"
              aria-current={item.id === active?.id ? "true" : undefined}
              onClick={() => {
                menu.current?.close();
                select(item.id);
              }}
            >
              <Store size={21} aria-hidden="true"/><span className="shop-listed-name">{item.name}</span><small className="shop-storage-tag" aria-hidden="true">端末内</small>{item.id===active?.id&&<Check size={18} aria-label="選択中"/>}
            </Button>
          ))}
          </> }
          </div>
          {!(remoteId&&(offline||pendingCount>0))&&<div className="shop-sheet-footer">
          {!remoteId&&!archived&&(!account||account.owner)&&onCloud&&<Button variant="ghost" onClick={()=>{menu.current?.close();onCloud();}}><CloudCheck size={18}/>クラウド保存について</Button>}
          {active && (!remoteId || (shared?.role === "owner" && account?.canManageStores)) && (
            <Button
              variant="default"
              onClick={() => {
                menu.current?.close();
                guardShopForm(()=>setMode(mode ? undefined : "rename"));
              }}
            >
              店舗管理
            </Button>
          )}
          {(!active || remoteId) && (
            <Button
              variant="outline"
              onClick={() => {
                menu.current?.close();
                select("add");
              }}
            >
              <Plus size={18} />
              端末に店舗を追加
            </Button>
          )}
          </div>}
          </div>
        </dialog>
      </div>
      {onHelp && <button type="button" className="shop-ai-help" onClick={onHelp}><span aria-hidden="true">✦</span> AIチャット</button>}
    </div>
      {mode && (
        <section>
          <h2>{mode === "add" ? "店舗を追加" : "店舗名を変更"}</h2>
          <form
            key={mode}
            ref={attachShopForm}
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const name = String(form.get("shop")).trim();
              if (busy || !await canSwitchShared()) return;
              if (!validShopName(name,mode==="rename"?active?.name:undefined))return notify(shopNameError);
              if (mode === "add" && cart.length)
                return notify("カートを空にしてください");
              setBusy(true);
              const stop = startLoading("店舗を保存中…");
              try {
                if (mode === "rename" && shared) {
                  await api("renameStore", { name }, shared.id);
                  await refresh();
                  setMode(undefined);
                  return;
                }
                if (mode === "add") {
                  const approval=await confirmOtherForms();
                  if (!approval) return;
                  await withCartWriteLock(db.name, async () => {
                    if (!archived) await assertNoActiveCart();
                    if(!approval())return;
                    const saved = form.has("duplicate") ? await duplicateShop(name) : saveShop(name);
                    markLocalGuidePending(localStorage,saved.id,shopGeneration);
                    if (!archived) await assertNoActiveCart();
                    if(!approval()){setItems(localShops());setMode(undefined);notify("店舗を追加しました。入力変更があるため現在の店舗を維持します");return;}
                    markShopFormClean();
                    switchShop(saved.id);
                  });
                  return;
                }
                saveShop(name, active?.id);
                setItems(localShops());
                setMode(undefined);
              } catch (error) {
                fail(error);
              } finally {
                stop();
                setBusy(false);
              }
            }}
          >
            <RequiredLegend />
            {mode==="add"&&<p>登録不要の端末内店舗を作ります。後から共有店舗に切り替え、クラウド保存や複数端末での利用ができます。招待を受けた場合は設定の「店舗に参加する」から参加します。</p>}
            <label>
              店舗名 <RequiredMark />
              <input
                name="shop"
                aria-label="店舗名"
                required
                aria-describedby="shop-name-hint"
                defaultValue={mode === "rename" ? active?.name : ""}
                onInput={event=>event.currentTarget.setCustomValidity(validShopName(event.currentTarget.value,mode==="rename"?active?.name:undefined)?"":shopNameError)}
              /><small id="shop-name-hint">20文字まで（現在の長い店舗名はそのまま使えます）</small>
            </label>
            {mode === "add" && active && (!remoteId || shared?.role === "owner") && (
              <div className="stack">
                <label>
                  <input type="checkbox" name="duplicate" />
                  「{active.name}」を複製する
                </label>
                <small>商品・在庫・画像・カテゴリー・決済QRを端末内の新しい店舗にコピーします。売上・返品履歴・スタッフは引き継ぎません。</small>
              </div>
            )}
            <div className="row">
              <Button
                type="button"
                variant="ghost"
                data-back
                onClick={() => guardShopForm(()=>setMode(undefined))}
              >
                キャンセル
              </Button>
              <Button type="submit" disabled={busy}>
                {mode === "add" ? "追加して切り替え" : "店舗名を保存"}
              </Button>
            </div>
          </form>
          {mode === "rename" && (
            <>
              {!shared && (
                <Button variant="outline" onClick={() => select("add")}>
                  <Plus size={18} />
                  店舗を追加
                </Button>
              )}
              <Button variant="outline" className="danger" disabled={busy} onClick={deleteShop}>
                店舗を削除
              </Button>
            </>
          )}
        </section>
      )}
    </>
  );
}
