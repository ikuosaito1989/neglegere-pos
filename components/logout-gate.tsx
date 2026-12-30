"use client";
import {useEffect,useState,useSyncExternalStore,type ReactNode} from "react";
import {logoutSnapshot,subscribeLogout,readLogout} from "../lib/logout-state";
import {Button} from "./button";
import {authorizedReload} from "../lib/unsaved-drafts";

export function LogoutGate({children}:{children:ReactNode}){
  const snapshot=useSyncExternalStore(subscribeLogout,logoutSnapshot,()=>"");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(snapshot==="reload"){authorizedReload(true);return;}
    try{
      const current=readLogout();
      if(current?.phase==="cleanup"&&!current.issue)void import("../lib/shared-logout").then(m=>m.sharedLogout()).catch(()=>undefined);
    }catch{/* A bad marker is left intact and displayed fail-closed. */}
  },[snapshot]);
  if(!snapshot)return children;
  let marker:ReturnType<typeof readLogout>=null;
  try{marker=readLogout();}catch{/* Malformed or inaccessible state fails closed. */}
  async function retry(){
    if(busy)return;
    setBusy(true);
    try{if(snapshot==="reload")authorizedReload(true);else if(marker)await (await import("../lib/shared-logout")).sharedLogout();}
    catch(error){if(!logoutSnapshot())(await import("../lib/store")).fail(error);/* Durable issue code otherwise. */}
    finally{setBusy(false);}
  }
  async function recover(){
    if(busy)return;
    setBusy(true);
    try{await (await import("../lib/shared-logout")).recoverProtectedLogout();}
    catch{/* Keep the protected state visible and do not discard any record. */}
    finally{setBusy(false);}
  }
  const text=marker?.issue==="protected"?"クラウド保存待ちの会計・保留・保存結果を確認できない操作が見つかりました。データを保護して処理を停止しています。元のアカウントで処理を確認してください。":
    marker?.issue==="account"?"ログイン状態が変わりました。別の画面を閉じてから確認してください。":
    marker?.issue==="retry"?"ログアウトの完了を確認できませんでした。通信を確認し、別の画面を閉じて再試行してください。":
    marker?.phase==="checking"?"すべての共有店舗にクラウド保存待ちの会計・保留・保存結果を確認できない操作がないか確認しています。":
    marker?.phase==="revoking"?"ログアウトを確認しています。":
    marker?.phase==="cleanup"?"この端末に保存された共有店舗のデータを削除しています。":
    "安全のため処理の確認が終わるまで共有店舗を利用できません。";
  return <main><section className="stack" role="status" aria-live="polite">
    <h1>ログアウト処理中</h1>
    <p>{text}</p><p>端末内店舗とクラウドの店舗原本は削除しません。</p>
    <Button disabled={busy||(!marker&&snapshot!=="reload")} onClick={()=>void retry()}>もう一度試す</Button>
    {marker?.issue==="protected"&&<Button variant="outline" disabled={busy} onClick={()=>void recover()}>元のアカウントで処理を確認</Button>}
  </section></main>;
}
