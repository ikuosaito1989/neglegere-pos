import {useUnsavedGuard} from "./unsaved-guard";
import {guardUnsaved} from "../lib/unsaved-drafts";
import { RequiredMark, RequiredLegend } from "./required-field";
import { startLoading } from "../lib/loading";
import { remoteId, mutate } from "../lib/shared";
import { useState,useRef } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, paymentQr, stamp, type PaymentQr } from "../lib/db";
import { resizePhoto } from "../lib/photo";
import { fail, notify } from "../lib/store";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import "./sales-overview.css";

const qrMethods = ["QR決済", "PayPay", "楽天ペイ", "d払い", "au PAY"];

export function PaymentQrCard({ payment }: { payment: PaymentQr }) {
  return (
    <div className="payment-qr">
      <strong>{payment.name}</strong>
      <img src={payment.src} alt={payment.name + "の決済QRコード"} />
      <p>QRコードを読み取ってお支払いください。</p>
    </div>
  );
}

export function PaymentQrSettings({ onBack, prepared }: {onBack?: () => void;prepared?:PaymentQr[]} = {}) {
  const [method, select] = useState("PayPay");
  const saved = useLiveQuery(() => db.paymentQrs.toArray()) ?? prepared;
  if (!saved) return onBack ? <section><BackHeading title="決済方法の設定" onBack={onBack} /><p role="status">読み込み中…</p></section> : null;
  return (
    <section>
      {onBack ? <BackHeading title="決済方法の設定" onBack={onBack} /> : <h2>決済方法の設定</h2>}
      <label>
        決済方法
        <select value={method} onChange={(e) => {const next=e.target.value; const target=e.currentTarget; guardUnsaved(()=>select(next)); target.value=method;}}>
          {qrMethods.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <PaymentQrForm
        key={method}
        method={method}
        saved={saved.find((qr) => qr.id === method)}
      />
    </section>
  );
}

function PaymentQrForm({
  method,
  saved,
}: {
  method: string;
  saved?: PaymentQr;
}) {
  const [name, rename] = useState(saved?.name ?? method);
  const [src, image] = useState(saved?.src ?? "");
  const [busy, wait] = useState(false);
  const baseline=useRef(JSON.stringify([saved?.name??method,saved?.src??""]));
  useUnsavedGuard(()=>{const current=JSON.stringify([name,src]);return current===baseline.current?undefined:current});
  const preview = src
    ? { ...stamp(method), name: name.trim() || method, src }
    : undefined;

  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        wait(true);
        const stop = startLoading("決済方法を保存中…");
        try {
          if (remoteId)
            await mutate("payment", { id: method, value: preview ?? null });
          else if (preview) {
            await db.paymentQrs.put(
              paymentQr.parse({
                ...preview,
                createdAt: saved?.createdAt ?? preview.createdAt,
              }),
            );
          } else {
            await db.paymentQrs.delete(method);
          }
          baseline.current=JSON.stringify([name,src]);
          notify("決済方法を保存しました");
        } catch (error) {
          fail(error);
        } finally {
          stop();
          wait(false);
        }
      }}
    >
      <RequiredLegend />
      <label>
        表示名 <RequiredMark />
        <input
          required
          maxLength={40}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <label>
        QRコード画像
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (
              !["image/png", "image/jpeg"].includes(file.type) ||
              file.size > 5 * 1024 * 1024
            ) {
              notify("5MB以下のPNGまたはJPEGを選んでください");
              return;
            }
            wait(true);
            const stop = startLoading("決済QR画像を読み込み中…");
            try {
              image(await resizePhoto(file, 1200, 0.98));
            } catch {
              notify("決済QR画像を読み込めませんでした");
            } finally {
              stop();
              wait(false);
            }
          }}
        />
      </label>
      <small>決済事業者から提供されたPNG・JPEG（最大5MB）</small>
      {preview ? <PaymentQrCard payment={preview} /> : (
        <div className="payment-qr payment-qr-placeholder" aria-label="未登録の決済QRプレビュー">
          <div className="payment-qr-name"><strong>{name.trim() || method}</strong><span className="payment-qr-unregistered">画像未登録</span></div>
          {/* Display-only artwork: never a payment object or source field. */}
          <img src="/lp/qr-payment-sample.webp" alt="決済できないQR画像の見本"/>
          <p>QR画像を登録するとここに表示されます</p>
        </div>
      )}
      <div className="row flex-wrap">
        {src && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => image("")}
          >
            画像を外す
          </Button>
        )}
        <Button disabled={busy || (!src && !saved)}>決済方法を保存</Button>
      </div>
    </form>
  );
}
