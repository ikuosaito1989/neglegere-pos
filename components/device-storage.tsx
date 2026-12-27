"use client";
import {useEffect,useRef} from "react";
import {AlertTriangle,Database,ChevronRight} from "lucide-react";
import {Button} from "./button";
import {useDeviceStorage,storageLevel,refreshDeviceStorage,openStorageDetails} from "../lib/device-storage";

export function useStorageMonitoring(){
  useEffect(()=>{
    const update=()=>{if(!document.hidden)void refreshDeviceStorage();};
    update();
    const timer=window.setInterval(update,60000);
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",update);document.removeEventListener("visibilitychange",update);};
  },[]);
}
const size=(n:number)=>n>=1024**3?(n/1024**3).toFixed(1)+" GB":Math.floor(n/1024**2).toLocaleString("ja-JP")+" MB";
export function DeviceStorageWarning({preview=false}:{preview?:boolean}){
  const {estimate,failed}=useDeviceStorage();
  const level=storageLevel(estimate,failed);
  if(level==="normal"||level==="unknown")return null;
  return <section className={"device-storage-warning"+(level==="critical"?" critical":"")} role={level==="critical"?"alert":"status"}>
    <AlertTriangle size={24} aria-hidden="true"/>
    <div><strong>{level==="critical"?"端末の保存容量が不足するおそれがあります":"端末の保存容量が少なくなっています"}</strong>
      <p>空き容量を確保してください。</p>
      {!preview&&<button type="button" onClick={openStorageDetails}>保存状況を見る <ChevronRight size={17}/></button>}
    </div>
  </section>;
}
function StorageValues(){
  const {estimate,failed}=useDeviceStorage();
  const level=storageLevel(estimate,failed);
  const percent=estimate&&estimate.quota>0?Math.min(100,Math.max(0,estimate.used/estimate.quota*100)):estimate?100:0;
  return <div className="device-storage-values">
    {estimate?<><div className="between"><span>使用量（推定）</span><b>{size(estimate.used)} / {size(estimate.quota)}</b></div>
      <div className={"device-storage-track "+level} role="progressbar" aria-label="端末の保存容量使用率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><span style={{width:percent+"%"}}/></div>
      <div className="between"><span>保存可能な残り（推定）</span><b>{size(estimate.remaining)}</b></div>
    </>:<p>このブラウザでは保存状況を確認できません。</p>}
    <small>端末の実際の空き容量とは異なり、ブラウザから取得した目安です。端末の保存容量不足によって、表示上の残りがあっても保存できない場合があります。</small>
    {failed&&<p role="alert">この起動中に容量不足による保存エラーが発生しました。</p>}
  </div>;
}
export function DeviceStorageCard({preview=false}:{preview?:boolean}){
  return <section aria-label="端末の保存状況" className="stack">
    <h2 className="flex items-center gap-2"><Database size={22} aria-hidden="true"/>端末の保存状況</h2>
    <StorageValues/>
    {!preview&&<Button variant="outline" onClick={()=>void refreshDeviceStorage()}>保存状況を確認し直す</Button>}
  </section>;
}
export function DeviceStorageDialog(){
  const mode=useDeviceStorage(s=>s.dialog);
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(mode&&!ref.current?.open)ref.current?.showModal();
    if(!mode&&ref.current?.open)ref.current.close();
  },[mode]);
  const close=()=>{useDeviceStorage.setState({dialog:null});};
  const uncertain=mode==="checkout-uncertain";
  const checkout=mode==="checkout-failed";
  return <dialog className="device-storage-dialog" ref={ref} aria-labelledby="device-storage-dialog-title" onCancel={e=>{e.preventDefault();close();}} onClose={close}>
    {mode==="details"?<>
      <h2 id="device-storage-dialog-title">端末の保存状況</h2>
      <StorageValues/>
      <p>空き容量を確保するか、端末内店舗は先にバックアップを保存してください。未同期の会計がある場合は、サイトデータやアプリを削除しないでください。</p>
      <Button variant="outline" onClick={()=>void refreshDeviceStorage()}>保存状況を確認し直す</Button>
      <Button onClick={close}>閉じる</Button>
    </>:<>
      <AlertTriangle className="device-storage-danger-icon" size={34} aria-hidden="true"/>
      <h2 id="device-storage-dialog-title">{uncertain?"会計結果の確認が必要です":"保存容量が不足しています"}</h2>
      <p>{uncertain?"保存容量が不足し、会計結果を確認できませんでした。同じ会計IDで結果を確認してください。新しい会計を作らないでください。":checkout?"会計データを保存できませんでした。カートの商品は残っています。端末の空き容量を確保してからもう一度お試しください。":"データの保存中に容量不足が発生しました。操作結果を確認し、空き容量を確保してからお試しください。"}</p>
      <Button autoFocus onClick={close}>{uncertain?"会計結果の確認へ":checkout?"カートに戻る":"閉じる"}</Button>
      <Button variant="ghost" onClick={openStorageDetails}>保存状況を見る <ChevronRight size={17}/></Button>
    </>}
  </dialog>;
}
