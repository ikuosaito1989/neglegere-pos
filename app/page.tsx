"use client";
import { ShopSwitcher } from "../components/shops";
import { useTabNavigation } from "../components/use-tab-navigation";
import Image from "next/image";
import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Package,
  Barcode,
  ScanLine,
  ChartNoAxesColumn,
  Settings,
  CircleCheck,
} from "lucide-react";
import { db } from "../lib/db";
import { Products } from "../components/products";
import { Print } from "../components/print";
import { Register } from "../components/register";
import { Reports, Preferences } from "../components/reports";
import { usePOS } from "../lib/store";
const tabs = ["商品", "バーコード", "レジ", "売上", "設定"];
const icons = [Package, Barcode, ScanLine, ChartNoAxesColumn, Settings];
export default function App() {
  const { tab, visit, gestures, preview, menu } = useTabNavigation(2);
  const products =
    useLiveQuery(() =>
      db.products
        .orderBy("updatedAt")
        .reverse()
        .filter((p) => !p.deleted)
        .toArray(),
    ) ?? [];
  const message = usePOS((s) => s.message);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && navigator.serviceWorker) {
      void navigator.serviceWorker.register("/sw.js").catch(console.warn);
    }
  }, []);
  function screen(index: number, isPreview = false) {
    return (
      <>
        <ShopSwitcher />
        {index === 0 ? (
          <Products products={products} />
        ) : index === 1 ? (
          <Print products={products} />
        ) : index === 2 ? (
          <Register preview={isPreview} products={products} />
        ) : index === 3 ? (
          <Reports />
        ) : (
          <Preferences />
        )}
      </>
    );
  }
  return (
    <>
      <header>
        <div>
          <a
            className="brand"
            href="https://neglegere.com"
            aria-label="neglegere ホーム"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Image
              src="/pos-logo.webp"
              alt=""
              width={84}
              height={57}
              unoptimized
            />
          </a>
        </div>
      </header>
      <main {...gestures} key={tab} aria-label={tabs[tab]}>
        {screen(tab)}
      </main>
      {preview !== null && (
        <div
          className="back-preview"
          style={{ top: preview.top }}
          inert
          aria-hidden="true"
        >
          <main>{screen(preview.tab, true)}</main>
        </div>
      )}
      {message && (
        <div role="status">
          {message.startsWith("会計完了") && <CircleCheck aria-hidden="true" />}
          {message}
        </div>
      )}
      <nav aria-label="メインメニュー">
        <div {...menu}>
          <span
            aria-hidden="true"
            className="tab-marker"
            style={{ transform: `translateX(${tab * 100}%)` }}
          />
          {tabs.map((t, i) => {
            const I = icons[i];
            return (
              <button
                key={t}
                aria-current={i === tab}
                onClick={() => {
                  visit(i);
                }}
              >
                <I />
                {t}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
