import {useLiveQuery} from "dexie-react-hooks";
import {useState} from "react";
import {captureSettingsOwner,listPendingMemberSettings,readPendingSettings,clearPendingSettings,isMemberSettings,SettingsSaveUncertain,type PendingMemberSettings} from "../lib/pending-settings-save";
import {verifyAndResolveMember,verifyMemberSettings,type MemberVerification} from "../lib/member-settings-save";
import {refresh,useShared} from "../lib/shared";
import {notify} from "../lib/store";
import {recoverOperation} from "../lib/operation-recovery";
import {confirmAction} from "./confirmation-dialog";
import {Button} from "./button";
import {withLoading} from "../lib/loading";
export function PendingStaffChanges({store}:{store:string}){
  const version=useShared(s=>s.catalogVersion),account=useShared(s=>s.account);
  const data=useLiveQuery(async()=>{
    try{
      const scope=await captureSettingsOwner();
      return scope.store===store?{scope,rows:await listPendingMemberSettings(scope)}:undefined;
    }catch{return undefined;}
  },[store,version]);
  const [status,setStatus]=useState<Record<string,MemberVerification>>({}),[busy,setBusy]=useState(false);
  if(!data?.scope.current()||!data.rows.length)return null;
  async function check(row:PendingMemberSettings,discard=false){
    const scope=await captureSettingsOwner();
    if(scope.store!==store)throw new SettingsSaveUncertain();
    const current=await readPendingSettings(row.id,scope);
    if(!current||!isMemberSettings(current)||current.operationId!==row.operationId)throw new SettingsSaveUncertain();
    if(discard){
      if(!await confirmAction("未確定の操作を破棄しますか？\nサーバーで確定している変更を取り消すことはありません。"))return;
      const result=await verifyMemberSettings(current,scope);
      await clearPendingSettings(current,scope);
      notify(result==="applied"?"保存結果を確認しました":"未確認の入力を破棄しました");
      void refresh().catch(()=>undefined);return;
    }
    const result=await verifyAndResolveMember(current,scope);
    if(result==="applied"){notify("保存結果を確認しました");void refresh().catch(()=>undefined);}
    else setStatus(previous=>({...previous,[current.operationId]:result}));
  }
  async function run(row:PendingMemberSettings,discard=false){
    if(busy)return;
    setBusy(true);
    try{await withLoading("スタッフ設定を確認中…",()=>check(row,discard));}
    catch(error){recoverOperation(error,()=>check(row));}
    finally{setBusy(false);}
  }
  return <div className="invite-card" role="status">
    <h3>スタッフ設定の保存結果を確認</h3>
    {data.rows.map(row=>{
      const member=account?.members.find(m=>m.staff===row.staff&&m.store===store);
      const result=status[row.operationId];
      return <div className="invite-history-row" key={row.operationId}>
        <p>{member?.name??"スタッフ一覧に現在ありません"}</p>
        <small>{row.kind==="memberName"?"表示名："+row.name:row.nextRole===null?"この店舗から外す":"権限："+(row.nextRole==="staff"?"スタッフ":"レジのみ")}</small>
        {result&&<p className="muted">{result==="unchanged"?"現在の設定に変更は確認できません。改めて編集するか、未確定の操作を破棄してください。":"別の端末で変更されたか、対象スタッフが変わりました。再送せず、現在の設定を確認してください。"}</p>}
        <Button variant="outline" disabled={busy} onClick={()=>void run(row)}>保存結果を確認する</Button>
        {result&&<Button variant="ghost" disabled={busy} onClick={()=>void run(row,true)}>未確定の操作を破棄</Button>}
      </div>;
    })}
  </div>;
}
