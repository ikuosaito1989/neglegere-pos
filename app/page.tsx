"use client";
import Image from "next/image";
import { useState, useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Package,
  Printer,
  ScanLine,
  ChartNoAxesColumn,
  Settings,
  WifiOff,
  CircleCheck,
  Loader,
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
  const [tab, set] = useState(2),
    [status, update] = useState("準備中");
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
    if (process.env.NODE_ENV !== "production" || !navigator.serviceWorker) {
      queueMicrotask(() => update("未準備"));
      return;
    }
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(() => update("オフライン対応"))
      .catch(() => update("準備失敗"));
  }, []);
  const Icon =
    status === "準備中"
      ? Loader
      : status === "オフライン対応"
        ? CircleCheck
        : WifiOff;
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
              src="/neglegere-logo.webp"
              alt=""
              width={80}
              height={50}
              unoptimized
            />
            <b>POS</b>
          </a>
          <button
            onClick={() => {
              set(4);
              window.scrollTo(0, 0);
            }}
          >
            <Icon size={15} />
            {status}
          </button>
        </div>
      </header>
      <main>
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
          <Preferences status={status} />
        )}
      </main>
      {message && <div role="status">{message}</div>}
      <nav>
        <div>
          {tabs.map((t, i) => {
            const I = icons[i];
            return (
              <button
                key={t}
                aria-current={i === tab}
                onClick={() => {
                  set(i);
                  window.scrollTo(0, 0);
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
