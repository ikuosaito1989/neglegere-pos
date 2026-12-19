import { useEffect, useState } from "react";
import { Store, ChevronDown, Plus } from "lucide-react";
import {
  shops,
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
  const cart = usePOS((s) => s.cart);
  useEffect(() => {
    function refresh() {
      setItems(shops());
    }
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const active = items.find((item) => item.id === currentShopId);
  if (!active) return null;
  function select(id: string) {
    if (id === currentShopId) return;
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
    <div className="stack">
      <div className="between">
        <label className="shop-select">
          <Store size={18} />
          <span className="truncate">{active.name}</span>
          <ChevronDown size={16} />
          <select
            aria-label="店舗を切り替える"
            value={active.id}
            onChange={(event) => select(event.target.value)}
          >
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value="add">＋ 店舗を追加</option>
          </select>
        </label>
        <Button
          variant="outline"
          className="shrink-0"
          onClick={() => setMode(mode ? undefined : "rename")}
        >
          店舗管理
        </Button>
      </div>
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
                  mode === "rename" ? active.id : undefined,
                );
                setItems(shops());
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
                defaultValue={mode === "rename" ? active.name : ""}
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
