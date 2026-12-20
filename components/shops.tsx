import { useEffect, useRef, useState } from "react";
import { useShared, selectShared, labels, remoteId } from "../lib/shared";
import { Store, ChevronDown, Plus } from "lucide-react";
import {
  localShops,
  saveShop,
  currentShopId,
  switchShop,
  type Shop,
} from "../lib/shops";
import { fail, notify, usePOS } from "../lib/store";
import { Button } from "./button";

export function ShopSwitcher() {
  const [items, setItems] = useState<Shop[]>([]);
  const [mode, setMode] = useState<"add" | "rename">();
  const menu = useRef<HTMLDetailsElement>(null);
  const cart = usePOS((s) => s.cart);
  const { account, active: shared, archived } = useShared();
  useEffect(() => {
    function refresh() {
      setItems(localShops());
    }
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [account, archived]);
  const active = shared ?? items.find((item) => item.id === currentShopId);
  if (!active && !archived) return null;
  function select(id: string) {
    if (!remoteId && id === currentShopId) return;
    if (cart.length)
      return notify("会計を完了するか、カートを空にしてください");
    if (id === "add") return setMode("add");
    try {
      switchShop(id);
    } catch (error) {
      fail(error);
    }
  }
  return (
    <div className="shop-bar stack">
      <details
        ref={menu}
        className="shop-menu"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !menu.current?.open) return;
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }}
      >
        <summary className="shop-select">
          <Store size={18} aria-hidden="true" />
          <span className="truncate">
            {active?.name ?? "店舗を選択"}
            {shared && " ・ " + labels[shared.role]}
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <section className="shop-menu-panel" aria-label="店舗一覧">
          {account && account.stores.length > 0 && (
            <>
              <small>共有店舗</small>
              {account.stores.map((s) => (
                <Button
                  key={s.id}
                  variant="ghost"
                  onClick={() => selectShared(s.id)}
                >
                  {s.name} ・ {labels[s.role]}
                </Button>
              ))}
              {items.length > 0 && <small>端末内の店舗</small>}
            </>
          )}
          {items.map((item) => (
            <Button
              key={item.id}
              variant="ghost"
              aria-current={item.id === active?.id ? "true" : undefined}
              onClick={() => {
                if (menu.current) menu.current.open = false;
                select(item.id);
              }}
            >
              {item.name}
            </Button>
          ))}
          {active && !remoteId && (
            <Button
              variant="outline"
              onClick={() => {
                if (menu.current) menu.current.open = false;
                setMode(mode ? undefined : "rename");
              }}
            >
              店舗管理
            </Button>
          )}
          {(!active || remoteId) && (
            <Button
              variant="outline"
              onClick={() => {
                if (menu.current) menu.current.open = false;
                select("add");
              }}
            >
              <Plus size={18} />
              端末に店舗を追加
            </Button>
          )}
        </section>
      </details>
      {mode && (
        <section>
          <h2>{mode === "add" ? "店舗を追加" : "店舗名を変更"}</h2>
          <form
            key={mode}
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(
                new FormData(event.currentTarget).get("shop"),
              ).trim();
              if (!name) return notify("店舗名を入力してください");
              if (mode === "add" && cart.length)
                return notify("カートを空にしてください");
              try {
                const saved = saveShop(
                  name,
                  mode === "rename" ? active?.id : undefined,
                );
                setItems(localShops());
                setMode(undefined);
                if (mode === "add") select(saved.id);
              } catch (error) {
                fail(error);
              }
            }}
          >
            <label>
              店舗名
              <input
                name="shop"
                required
                maxLength={40}
                defaultValue={mode === "rename" ? active?.name : ""}
              />
            </label>
            <div className="row">
              <Button
                type="button"
                variant="ghost"
                data-back
                onClick={() => setMode(undefined)}
              >
                キャンセル
              </Button>
              <Button type="submit">
                {mode === "add" ? "追加して切り替え" : "店舗名を保存"}
              </Button>
            </div>
          </form>
          {mode === "rename" && (
            <Button variant="outline" onClick={() => select("add")}>
              <Plus size={18} />
              店舗を追加
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
