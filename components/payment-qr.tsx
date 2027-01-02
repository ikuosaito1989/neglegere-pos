import {ActionReason,RequiredMark} from "./required-field";
import {SkeletonImage,SkeletonRows} from "./skeleton";
import { native } from "../lib/platform";
import {useUnsavedGuard} from "./unsaved-guard";
import {guardUnsaved} from "../lib/unsaved-drafts";
import { startLoading } from "../lib/loading";
import { remoteId } from "../lib/shared";
import {pendingPaymentQr,savePaymentQr,confirmPaymentQr,inspectPaymentConflict,discardPaymentConflict} from "../lib/payment-qr-save";
import {SettingsSaveUncertain,SettingsSaveConflict} from "../lib/pending-settings-save";
import {recoverOperation,requiresOperationRecovery} from "../lib/operation-recovery";
import {publicErrorMessage} from "../lib/public-error";
import { useState,useRef,useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, stamp, type PaymentQr } from "../lib/db";
import { resizePhoto } from "../lib/photo";
import { fail, notify } from "../lib/store";
import {confirmAction} from "./confirmation-dialog";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import "./sales-overview.css";

const qrMethods = ["QR決済", "PayPay", "楽天ペイ", "d払い", "au PAY"];

export function PaymentQrCard({ payment }: { payment: PaymentQr }) {
  return (
    <div className="payment-qr">
      <strong>{payment.name}</strong>
      <SkeletonImage width={230} height={230} src={payment.src} alt={payment.name + "の決済QRコード"} />
      <p>QRコードを読み取ってお支払いください。</p>
    </div>
  );
}

export function PaymentQrSettings({ onBack, prepared }: {onBack?: () => void;prepared?:PaymentQr[]} = {}) {
  const [method, select] = useState("PayPay");
  const saved = useLiveQuery(() => db.paymentQrs.toArray()) ?? prepared;
  if (!saved) return <section>{onBack?<BackHeading title="決済方法の設定" onBack={onBack}/>:<h2>決済方法の設定</h2>}<SkeletonRows label="決済方法を読み込み中" rows={3}/></section>;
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
  const [loadingPending,setLoadingPending]=useState(Boolean(remoteId));
  const [uncertain,setUncertain]=useState(false);
  const [pendingLocked,setPendingLocked]=useState(false);
  const [error,setError]=useState("");
  const [conflict,setConflict]=useState<Awaited<ReturnType<typeof inspectPaymentConflict>>>();
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    let live=true;
    void pendingPaymentQr(method).then(pending=>{
      if(!live)return;setLoadingPending(false);if(!pending)return;
      rename(pending.value?.name??pending.initial?.name??method);image(pending.value?.src??"");
      setPendingLocked(true);setUncertain(true);setError(new SettingsSaveUncertain().message);
    }).catch(e=>{if(live)recoverOperation(e);});
    return()=>{live=false;alive.current=false;};
  },[method]);
  async function checkResult(){
    const outcome=await confirmPaymentQr(method);
    if(!alive.current)return;
    if(outcome.saved){
      setConflict(undefined);
      const n=outcome.actual?.name??method,s=outcome.actual?.src??"";
      rename(n);image(s);setBaseline(JSON.stringify([n,s]));setError("");setUncertain(false);setPendingLocked(false);notify("決済方法を保存しました");
    }else{setConflict(undefined);setUncertain(false);setError("現在の決済設定に変更は確認できません。入力内容を確認してから、同じ内容を保存できます。");}
  }
  function showPending(e:unknown){
    setUncertain(true);setPendingLocked(true);setError(publicErrorMessage(e));
    if(e instanceof SettingsSaveConflict)void inspectPaymentConflict(method).then(setConflict).catch(()=>undefined);
    recoverOperation(e,async()=>{try{await checkResult();}catch(error){if(error instanceof SettingsSaveConflict)void inspectPaymentConflict(method).then(setConflict).catch(()=>undefined);throw error;}});
  }
  async function discardConflict(){
    if(!conflict||busy||!await confirmAction("現在の決済設定を残し、端末に保留した入力内容だけを破棄しますか？ サーバー設定は変更しません。通信の遅延で後から反映される場合があるため、決済設定を再確認してください。"))return;
    wait(true);
    try{const actual=await discardPaymentConflict(method,conflict);if(!alive.current)return;
      const n=actual?.name??method,s=actual?.src??"";rename(n);image(s);setBaseline(JSON.stringify([n,s]));
      setConflict(undefined);setPendingLocked(false);setUncertain(false);setError("");notify("保留入力を破棄しました");
    }catch(e){if(alive.current)showPending(e);}finally{if(alive.current)wait(false);}
  }
  const [baseline,setBaseline]=useState(JSON.stringify([saved?.name??method,saved?.src??""]));
  useUnsavedGuard(()=>{if(pendingLocked)return undefined;const current=JSON.stringify([name,src]);return current===baseline?undefined:current});
  const preview = src
    ? { ...stamp(method), name: name.trim() || method, src }
    : undefined;

  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy||uncertain||loadingPending) return;
        wait(true);
        const stop = startLoading("決済方法を保存中…");
        try {
          await savePaymentQr(method,saved,preview??null);
          const savedName=preview?.name??method;
          rename(savedName);
          setBaseline(JSON.stringify([savedName,src]));
          setError("");setPendingLocked(false);notify("決済方法を保存しました");
        } catch (error) {
          if(alive.current){if(error instanceof SettingsSaveUncertain||error instanceof SettingsSaveConflict)showPending(error);else if(requiresOperationRecovery(error))recoverOperation(error);else fail(error);}
        } finally {
          stop();
          wait(false);
        }
      }}
    >
      <label>
        表示名
        <input
          placeholder={method}
          aria-describedby="payment-qr-name-hint"
          maxLength={40}
          disabled={busy||pendingLocked||loadingPending}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <small id="payment-qr-name-hint">空欄の場合は選択した決済方法の名前を使います。</small>
      <label>
        QRコード画像 {!saved&&<RequiredMark/>}
        <input aria-required={!saved}
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy||pendingLocked||loadingPending}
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
          <SkeletonImage width={230} height={230} src={native?"/qr-payment-sample.webp":"/lp/qr-payment-sample.webp"} alt="決済できないQR画像の見本"/>
          <p>QR画像を登録するとここに表示されます</p>
        </div>
      )}
      {error&&<p role="alert">{error}</p>}
      {conflict&&<section className="stack"><h3>現在の決済設定（サーバー）</h3>{conflict.actual?<PaymentQrCard payment={conflict.actual}/>:<p>QR画像は登録されていません</p>}
        <Button type="button" variant="outline" disabled={busy} onClick={()=>void discardConflict()}>現在の設定を残し保留入力を破棄</Button></section>}
      {uncertain&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{wait(true);void checkResult().catch(showPending).finally(()=>wait(false));}}>保存結果を確認する</Button>}
      <div className="row flex-wrap">
        {src && (
          <Button
            type="button"
            variant="outline"
            disabled={busy||pendingLocked||loadingPending}
            onClick={() => image("")}
          >
            画像を外す
          </Button>
        )}
        <ActionReason id="payment-qr-reason" reason={!busy&&!uncertain&&!loadingPending&&!src&&!saved&&"QRコード画像を選択してください。"}/><Button aria-describedby={!busy&&!uncertain&&!loadingPending&&!src&&!saved?"payment-qr-reason":undefined} disabled={busy || uncertain || loadingPending || (!src && !saved)}>決済方法を保存</Button>
      </div>
    </form>
  );
}
