import {api,useShared,scopeBlockedKey,type Account} from "./shared";
import {clearPendingSettings,SettingsSaveUncertain,type PendingMemberSettings,type SettingsOwner} from "./pending-settings-save";
export type MemberVerification="applied"|"unchanged"|"conflict";
export async function verifyMemberSettings(row:PendingMemberSettings,scope:SettingsOwner):Promise<MemberVerification>{
  if(!scope.current()||row.store!==scope.store||row.role!=="owner"||(row.tokenHash!==scope.tokenHash&&!(row.actor&&row.actor===scope.actor)))throw new SettingsSaveUncertain();
  const account=await api<Account>("account",undefined,scope.store,10000,undefined,scope.token);
  if(!scope.current())throw new SettingsSaveUncertain();
  if(!account.owner||!account.stores.some(store=>store.id===scope.store&&store.role==="owner")){
    localStorage.setItem(scopeBlockedKey(),crypto.randomUUID());
    useShared.setState({active:null,account:null,offline:false,error:"店舗の権限を確認してください"});
    throw new SettingsSaveUncertain();
  }
  const current=account.members.find(member=>member.store===scope.store&&member.staff===row.staff);
  if(row.kind==="memberName"){
    if(current?.name===row.name&&current.nameRevision===row.initial.revision+1)return "applied";
    if(current?.name===row.initial.name&&current.nameRevision===row.initial.revision)return "unchanged";
  }else{
    if(row.nextRole===null?!current:current?.role===row.nextRole)return "applied";
    if(current?.role===row.initialRole)return "unchanged";
  }
  return "conflict";
}
export async function verifyAndResolveMember(row:PendingMemberSettings,scope:SettingsOwner){
  const result=await verifyMemberSettings(row,scope);
  if(result==="applied")await clearPendingSettings(row,scope);
  return result;
}
