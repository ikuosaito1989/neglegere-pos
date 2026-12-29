import {useRef,useState} from "react";
import {api,refresh,remoteId,useShared,type Account,type SharedShop} from "../lib/shared";
import {notify} from "../lib/store";
import {isNavigationInterruption} from "../lib/page-lifecycle";
import {detailTransition} from "../lib/detail-transition";
import {BackHeading} from "./back-heading";
import {Button} from "./button";
import {RequiredMark,RequiredLegend} from "./required-field";
import {useUnsavedGuard} from "./unsaved-guard";
import {withLoading} from "../lib/loading";

export type NameMember=Account["members"][number]&{nameRevision:number};
export type NameEdit={member:NameMember;token:string};
function validName(name:string){
  const value=name.trim(),key=value.normalize("NFKC").trim().toLowerCase();
  return Boolean(key&&key!=="管理者"&&value.length<=40&&!/[\u0000-\u001f\u007f]/.test(value));
}
export function staffNameOwner(store:string,token:string|null){
  const state=useShared.getState();
  return Boolean(token&&localStorage.getItem("pos.session")===token&&remoteId===store&&
    (localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===store&&
    state.active?.id===store&&state.active.role==="owner"&&state.account?.owner&&
    state.account.staffDisplayNames&&state.account.stores.some(shop=>shop.id===store&&shop.role==="owner"));
}
export function StaffDisplayName({edit,store,onBack}:{edit:NameEdit;store:SharedShop;onBack:()=>void}){
  const {member,token}=edit;
  const [name,change]=useState(member.name),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [unknown,setUnknown]=useState(false),[stale,setStale]=useState(false);
  const lock=useRef(false),clean=useRef(false);
  const protect=useUnsavedGuard(()=>!clean.current&&name!==member.name?name:undefined);
  const state=useShared();
  const online=Boolean(state.active?.id===store.id&&state.active.role==="owner"&&state.account?.staffDisplayNames&&!state.offline&&!state.error&&!state.pendingCount&&navigator.onLine);
  const changed=name.trim()!==member.name;
  function authorized(){return staffNameOwner(store.id,token)}
  async function saved(result:{name:string;revision:number}){
    if(!authorized())return;
    clean.current=true;
    // Update only the verified member, and never replace a newer revision.
    useShared.setState(current=>{
      if(!current.account||!authorized())return current;
      return {account:{...current.account,members:current.account.members.map(row=>row.store===store.id&&row.staff===member.staff&&(row.nameRevision??0)<=result.revision?{...row,name:result.name,nameRevision:result.revision}:row)}};
    });
    notify("表示名を保存しました");
    await detailTransition("back",onBack);
    void refresh().catch(()=>undefined);
  }
  async function verifyResult(value:string){
    if(!authorized()||!navigator.onLine)return;
    try{
      const account=await api<Account>("account",undefined,store.id,10000,undefined,token);
      if(!authorized())return;
      if(!account.owner||!account.stores.some(shop=>shop.id===store.id&&shop.role==="owner")){
        useShared.setState({active:null,account:null,offline:false,error:"店舗の権限を確認してください"});
        return;
      }
      const latest=account.members.find(row=>row.store===store.id&&row.staff===member.staff);
      if(latest?.name===value&&latest.nameRevision===member.nameRevision+1){
        await saved({name:latest.name,revision:latest.nameRevision});return;
      }
      if(latest?.name===member.name&&latest.nameRevision===member.nameRevision){
        setUnknown(false);setError("まだ変更を確認できませんでした。内容を確認して保存し直してください。");return;
      }
      setUnknown(false);setStale(true);setError("表示名またはスタッフ一覧が更新されました。開き直して確認してください。");
      void refresh().catch(()=>undefined);
    }catch(e){if(!isNavigationInterruption(e)&&authorized())setError("保存結果を確認できません。通信復旧後に確認してください。");}
  }
  async function submit(){
    if(lock.current||!online||!authorized()||stale||!changed||!validName(name))return;
    lock.current=true;setBusy(true);setError("");
    const value=name.trim();
    try{
      await withLoading(unknown?"保存結果を確認中…":"表示名を保存中…",async()=>{
        if(unknown){await verifyResult(value);return;}
        try{
          const result=await api<{name:string;revision:number}>("staffDisplayName",{staff:member.staff,name:value,revision:member.nameRevision},store.id,20000,undefined,token);
          if(!authorized())return;
          if(result.name!==value||result.revision!==member.nameRevision+1)throw Error("保存結果を確認できません");
          await saved(result);
        }catch(e){
          if(!authorized()||isNavigationInterruption(e))return;
          const message=e instanceof Error?e.message:"";
          if(message==="この店舗では同じ表示名を使用できません。別の名前を指定してください"||message==="表示名は1〜40文字で入力してください"||message==="未同期の会計を同期してから操作してください"){
            setError(message);return;
          }
          setUnknown(true);setError("保存結果を確認できません。通信復旧後に確認してください。");
          await verifyResult(value);
        }
      });
    }finally{lock.current=false;setBusy(false);}
  }
  return <section className="invite-screen">
    <BackHeading title="スタッフの表示名編集" disabled={busy} protect={protect} onBack={onBack}/>
    <div className="invite-card">
      <p className="muted">{store.name} ・ {member.role==="cashier"?"レジのみ":"スタッフ"}</p>
      <RequiredLegend/>
      <form className="invite-member-name-form" onSubmit={event=>{event.preventDefault();void submit()}}>
        <label>表示名 <RequiredMark/><input aria-label="表示名" required maxLength={40} value={name} disabled={busy||unknown||stale} onChange={event=>{change(event.target.value);setError("")}}/></label>
        <small className="muted">店舗内で使用する名前です。ログイン情報、権限、過去の会計は変更されません。</small>
        {!validName(name)&&<p className="invite-error" role="status">表示名は1〜40文字で入力してください。「管理者」は使用できません。</p>}
        {error&&<p className="invite-error" role="alert">{error}</p>}
        <Button type="submit" disabled={busy||!online||stale||!changed||!validName(name)}>{unknown?"保存結果を確認":"表示名を保存"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>protect(()=>void detailTransition("back",onBack))}>キャンセル</Button>
      </form>
    </div>
  </section>;
}
