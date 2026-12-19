"use client";
import { scrollToPageTop } from "../lib/scroll";
import Image from "next/image";
import { useState, useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Package,
  Printer,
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
const tabs = ["商品", "印刷", "レジ", "売上", "設定"];
const icons = [Package, Printer, ScanLine, ChartNoAxesColumn, Settings];
export default function App() {
  const [logoReady, setLogoReady] = useState(false);
  const [launched, setLaunched] = useState(false);
  useEffect(() => {
    if (!logoReady) return;
    const timer = window.setTimeout(() => setLaunched(true), 1100);
    return () => window.clearTimeout(timer);
  }, [logoReady]);
  const [tab, set] = useState(2);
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
    // WebKit exposes this flag when an Apple device launches from its Home Screen.
    if ((navigator as Navigator & { standalone?: boolean }).standalone !== true)
      return;
    const root = document.documentElement;
    root.setAttribute("data-ios-standalone", "");
    return () => root.removeAttribute("data-ios-standalone");
  }, []);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && navigator.serviceWorker) {
      void navigator.serviceWorker.register("/sw.js").catch(console.warn);
    }
  }, []);
  return (
    <>
      <div className="launch" data-launched={launched} aria-hidden="true">
        <Image
          src="/pos-logo.webp"
          alt=""
          onLoad={() => setLogoReady(true)}
          onError={() => setLogoReady(true)}
          width={230}
          height={157}
          unoptimized
          preload
        />
      </div>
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
      <main key={tab}>
        <h1>
          {tabs[tab]}
          {tab === 0 ? "管理" : tab === 3 ? "管理" : ""}
        </h1>
        {tab === 0 ? (
          <Products products={products} />
        ) : tab === 1 ? (
          <Print products={products} />
        ) : tab === 2 ? (
          <Register products={products} />
        ) : tab === 3 ? (
          <Reports />
        ) : (
          <Preferences />
        )}
      </main>
      {message && (
        <div role="status">
          {message.startsWith("会計完了") && <CircleCheck aria-hidden="true" />}
          {message}
        </div>
      )}
      <nav>
        <div>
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
                  set(i);
                  scrollToPageTop();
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
