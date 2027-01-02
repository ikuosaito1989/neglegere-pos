import {useEffect,useRef,useState} from "react";
import {api,refresh,remoteId,useShared,type Account,type SharedShop} from "../lib/shared";
import {notify} from "../lib/store";
import {isNavigationInterruption} from "../lib/page-lifecycle";
import {detailTransition} from "../lib/detail-transition";
import {BackHeading} from "./back-heading";
import {Button} from "./button";
import {RequiredMark, RequiredLegend, ActionReason} from "./required-field";
import {useUnsavedGuard} from "./unsaved-guard";
import {withLoading} from "../lib/loading";
import {captureSettingsOwner,clearPendingSettings,listPendingMemberSettings,memberPendingId,pendingRecordBase,stageSettingsSave,SettingsSaveUncertain,type PendingMemberName,type SettingsOwner} from "../lib/pending-settings-save";
import {verifyMemberSettings} from "../lib/member-settings-save";
import {recoverOperation} from "../lib/operation-recovery";

export type NameMember=Account["members"][number]&{nameRevision:number};
export type NameEdit={member:NameMember;token:string;scope:SettingsOwner;pending?:PendingMemberName;draftName?:string};
let draft:{store:string;tokenHash:string;staff:string;revision:number;name:string}|undefined;
function sameDraft(scope:SettingsOwner,member:NameMember){return draft?.store===scope.store&&draft.tokenHash===scope.tokenHash&&draft.staff===member.staff&&draft.revision===member.nameRevision}
export async function prepareNameEdit(member:NameMember):Promise<NameEdit>{
  const scope=await captureSettingsOwner();
  if(!staffNameOwner(scope.store,scope.token))throw new SettingsSaveUncertain();
  const pending=(await listPendingMemberSettings(scope)).find(row=>row.staff===member.staff);
  if(pending?.kind==="memberAccess")throw new SettingsSaveUncertain();
  return {member,token:scope.token,scope,pending,draftName:sameDraft(scope,member)?draft?.name:undefined};
}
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
  const initial=edit.pending?.initial??{name:member.name,revision:member.nameRevision};
  const [pending,setPending]=useState(edit.pending);
  const [name,change]=useState(edit.pending?.name??edit.draftName??member.name),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [unknown,setUnknown]=useState(Boolean(edit.pending)),[stale,setStale]=useState(false);
  const lock=useRef(false),clean=useRef(false),alive=useRef(true);
  const protect=useUnsavedGuard(()=>!clean.current&&!pending&&name!==initial.name?name:undefined);
  const state=useShared();
  const online=Boolean(state.active?.id===store.id&&state.active.role==="owner"&&state.account?.staffDisplayNames&&!state.offline&&!state.error&&!state.pendingCount&&navigator.onLine);
  const changed=name.trim()!==initial.name;
  function authorized(){return staffNameOwner(store.id,token)&&edit.scope.current()}
  function forgetDraft(){if(sameDraft(edit.scope,member))draft=undefined}
  function close(){forgetDraft();onBack();}
  // An actual connectivity loss can route Settings to the register. Retain
  // unsent input only in this same live session, not across account changes.
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;if((localStorage.getItem("pos.session")!==edit.token||navigator.onLine&&!useShared.getState().offline)&&sameDraft(edit.scope,member))draft=undefined}},[edit.scope,member]);
  async function saved(result:{name:string;revision:number},row:PendingMemberName,scope:SettingsOwner){
    if(!scope.current())throw new SettingsSaveUncertain();
    await clearPendingSettings(row,scope);
    if(!authorized()||!alive.current){if(scope.current()){notify("表示名の保存結果を確認しました");void refresh().catch(()=>undefined);}return;}
    clean.current=true;forgetDraft();
    useShared.setState(current=>{
      if(!current.account||!authorized())return current;
      return {account:{...current.account,members:current.account.members.map(item=>item.store===store.id&&item.staff===member.staff&&(item.nameRevision??0)<=result.revision?{...item,name:result.name,nameRevision:result.revision}:item)}};
    });
    notify("表示名を保存しました");
    await detailTransition("back",close);
    void refresh().catch(()=>undefined);
  }
  async function verifyResult(row:PendingMemberName,scope:SettingsOwner){
    if(!authorized())throw new SettingsSaveUncertain();
    const result=await verifyMemberSettings(row,scope);
    if(result==="applied"){await saved({name:row.name,revision:row.initial.revision+1},row,scope);return;}
    if(result==="unchanged"){setUnknown(false);setError("まだ変更を確認できませんでした。内容を確認して保存し直してください。");return;}
    setUnknown(false);setStale(true);setError("表示名またはスタッフ一覧が更新されました。開き直して確認してください。");
    void refresh().catch(()=>undefined);
  }
  async function submit(){
    if(lock.current||!online||!authorized()||stale||!changed||!validName(name))return;
    lock.current=true;setBusy(true);setError("");
    const value=name.trim();
    let durable=pending;
    try{
      const scope=await captureSettingsOwner();
      if(scope.store!==store.id||scope.token!==token)throw new SettingsSaveUncertain();
      await withLoading(unknown?"保存結果を確認中…":"表示名を保存中…",async()=>{
        if(unknown&&durable){await verifyResult(durable,scope);return;}
        const row:PendingMemberName=durable??{...pendingRecordBase(memberPendingId(scope,member.staff,"memberName"),scope),kind:"memberName",staff:member.staff,initial,name:value};
        await stageSettingsSave(row,scope);durable=row;setPending(row);setUnknown(true);
        try{
          const result=await api<{name:string;revision:number}>("staffDisplayName",{staff:row.staff,name:row.name,revision:row.initial.revision},store.id,20000,undefined,scope.token);
          if(!scope.current()||result.name!==row.name||result.revision!==row.initial.revision+1)throw new SettingsSaveUncertain();
          await saved(result,row,scope);
        }catch(e){
          if(!scope.current()||isNavigationInterruption(e))return;
          const message=e instanceof Error?e.message:"";
          if(message==="この店舗では同じ表示名を使用できません。別の名前を指定してください"||message==="表示名は1〜40文字で入力してください"||message==="未同期の会計を同期してから操作してください"){
            await clearPendingSettings(row,scope);durable=undefined;setPending(undefined);setUnknown(false);setError(message);return;
          }
          try{await verifyResult(row,scope);}
          catch{setError("保存結果を確認できません。通信復旧後に確認してください。");throw new SettingsSaveUncertain();}
        }
      });
    }catch(error){
      if(authorized()&&!isNavigationInterruption(error)){
        setError("保存結果を確認できません。通信復旧後に確認してください。");
        const current=durable;
        recoverOperation(error,current?async()=>verifyResult(current,await captureSettingsOwner()):undefined);
      }
    }finally{lock.current=false;setBusy(false);}
  }
  return <section className="invite-screen">
    <BackHeading title="スタッフの表示名編集" disabled={busy} protect={protect} onBack={close}/>
    <div className="invite-card">
      <p className="muted">{store.name} ・ {member.role==="cashier"?"レジのみ":"スタッフ"}</p>
      <RequiredLegend/>
      <form className="invite-member-name-form" onSubmit={event=>{event.preventDefault();void submit()}}>
        <label>表示名 <RequiredMark/><input aria-label="表示名" required maxLength={40} value={name} disabled={busy||Boolean(pending)||stale} onChange={event=>{change(event.target.value);setError("");draft={store:edit.scope.store,tokenHash:edit.scope.tokenHash,staff:member.staff,revision:member.nameRevision,name:event.target.value}}}/></label>
        <small className="muted">店舗内で使用する名前です。ログイン情報、権限、過去の会計は変更されません。</small>
        {!validName(name)&&<p className="invite-error" role="status">表示名は1〜40文字で入力してください。「管理者」は使用できません。</p>}
        {error&&<p className="invite-error" role="alert">{error}</p>}
        <ActionReason id="staff-name-reason" reason={!busy&&(!online?"通信接続を確認してください。":stale?"店舗または権限を確認してください。":!validName(name)?"表示名を1〜40文字で入力してください。":!changed?"変更がありません。":false)}/><Button aria-describedby={!busy&&(!online||stale||!changed||!validName(name))?"staff-name-reason":undefined} type="submit" disabled={busy||!online||stale||!changed||!validName(name)}>{busy?"処理中…":unknown?"保存結果を確認":"表示名を保存"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>protect(()=>void detailTransition("back",close))}>キャンセル</Button>
      </form>
    </div>
  </section>;
}
