import {useUnsavedGuard} from "./unsaved-guard";
import {guardUnsaved} from "../lib/unsaved-drafts";
import { RequiredMark, RequiredLegend } from "./required-field";
import { startLoading } from "../lib/loading";
import { remoteId } from "../lib/shared";
import {pendingPaymentQr,savePaymentQr,confirmPaymentQr} from "../lib/payment-qr-save";
import {SettingsSaveUncertain,SettingsSaveConflict} from "../lib/pending-settings-save";
import {recoverOperation,requiresOperationRecovery} from "../lib/operation-recovery";
import {publicErrorMessage} from "../lib/public-error";
import { useState,useRef,useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, stamp, type PaymentQr } from "../lib/db";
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

export function PaymentQrSettings({ onBack }: {onBack?: () => void} = {}) {
  const [method, select] = useState("PayPay");
  const saved = useLiveQuery(() => db.paymentQrs.toArray());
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
  const [uncertain,setUncertain]=useState(false);
  const [pendingLocked,setPendingLocked]=useState(false);
  const [error,setError]=useState("");
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    let live=true;
    void pendingPaymentQr(method).then(pending=>{
      if(!live||!pending)return;
      rename(pending.value?.name??pending.initial?.name??method);image(pending.value?.src??"");
      setPendingLocked(true);setUncertain(true);setError(new SettingsSaveUncertain().message);
    }).catch(e=>{if(live)recoverOperation(e);});
    return()=>{live=false;alive.current=false;};
  },[method]);
  async function checkResult(){
    const outcome=await confirmPaymentQr(method);
    if(!alive.current)return;
    if(outcome.saved){
      const n=outcome.actual?.name??method,s=outcome.actual?.src??"";
      rename(n);image(s);baseline.current=JSON.stringify([n,s]);setError("");setUncertain(false);setPendingLocked(false);notify("決済方法を保存しました");
    }else{setUncertain(false);setError("現在の決済設定に変更は確認できません。入力内容を確認してから、同じ内容を保存できます。");}
  }
  function showPending(e:unknown){
    setUncertain(true);setPendingLocked(true);setError(publicErrorMessage(e));recoverOperation(e,checkResult);
  }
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
        if (busy||uncertain) return;
        wait(true);
        const stop = startLoading("決済方法を保存中…");
        try {
          await savePaymentQr(method,saved,preview??null);
          baseline.current=JSON.stringify([name,src]);
          setError("");setPendingLocked(false);notify("決済方法を保存しました");
        } catch (error) {
          if(alive.current){if(error instanceof SettingsSaveUncertain||error instanceof SettingsSaveConflict)showPending(error);else if(requiresOperationRecovery(error))recoverOperation(error);else fail(error);}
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
          disabled={busy||pendingLocked}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <label>
        QRコード画像
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy||pendingLocked}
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
      {error&&<p role="alert">{error}</p>}
      {uncertain&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{wait(true);void checkResult().catch(showPending).finally(()=>wait(false));}}>保存結果を確認する</Button>}
      <div className="row flex-wrap">
        {src && (
          <Button
            type="button"
            variant="outline"
            disabled={busy||pendingLocked}
            onClick={() => image("")}
          >
            画像を外す
          </Button>
        )}
        <Button disabled={busy || uncertain || (!src && !saved)}>決済方法を保存</Button>
      </div>
    </form>
  );
}
