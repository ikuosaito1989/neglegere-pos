import {db,paymentQr,type PaymentQr} from "./db";
import {api,refresh,remoteId,withSharedOperation,SharedNetworkError,useShared,scheduleMutationRefresh} from "./shared";
import {captureSettingsOwner,readPendingSettings,paymentPendingId,pendingRecordBase,stageSettingsSave,clearPendingSettings,samePayment,SettingsSaveUncertain,SettingsSaveConflict,type SettingsOwner,type PendingPaymentQr} from "./pending-settings-save";
import {publishConfirmedPayment} from "./shared-confirmed-mutation";
import {capturePageLifecycle,pageLifecycleEnded,isNavigationInterruption} from "./page-lifecycle";
import {requiresOperationRecovery} from "./operation-recovery";

async function authoritativePayment(method:string,scope:SettingsOwner){
  // A failed refresh throws, even if stale/offline cache is still rendered.
  await refresh();
  if(!scope.current()||useShared.getState().pendingCount)throw new SettingsSaveUncertain();
  return db.transaction("r",db.sharedSync,db.paymentQrs,async()=>{
    const snapshot=await db.sharedSync.get("snapshot"),actual=await db.paymentQrs.get(method);
    if(!scope.current()||snapshot?.shop.id!==scope.store||snapshot.shop.role!=="owner"||snapshot.tokenHash!==scope.tokenHash)throw new SettingsSaveUncertain();
    return actual??null;
  });
}
export async function pendingPaymentQr(method:string){
  if(!remoteId)return undefined;
  const scope=await captureSettingsOwner();
  const row=await readPendingSettings(paymentPendingId(method),scope);
  return row?.kind==="payment"?row:undefined;
}
export async function confirmPaymentQr(method:string){
  const scope=await captureSettingsOwner();
  const pending=await readPendingSettings(paymentPendingId(method),scope);
  if(pending?.kind!=="payment")throw new SettingsSaveUncertain();
  const actual=await authoritativePayment(method,scope);
  if(samePayment(actual,pending.value)){
    await withSharedOperation(()=>clearPendingSettings(pending,scope));return {saved:true,actual};
  }
  if(!samePayment(actual,pending.initial))throw new SettingsSaveConflict();
  return {saved:false,actual};
}
export async function savePaymentQr(method:string,initial:PaymentQr|undefined,value:PaymentQr|null){
  if(value) value=paymentQr.parse(value);
  if(!remoteId){
    if(value)await db.paymentQrs.put({...value,createdAt:initial?.createdAt??value.createdAt});
    else await db.paymentQrs.delete(method);
    return;
  }
  const scope=await captureSettingsOwner();
  const pending=await readPendingSettings(paymentPendingId(method),scope) as PendingPaymentQr|undefined;
  if(pending){
    if(!samePayment(value,pending.value))throw new SettingsSaveUncertain();
    const outcome=await confirmPaymentQr(method);if(outcome.saved)return;
    // Explicit submit permits resending the exact same setting only, and only
    // after readback showed its original baseline was not changed.
    value=pending.value;
  }
  const row=pending??{...pendingRecordBase(paymentPendingId(method),scope),kind:"payment" as const,initial:initial??null,value};
  let published=false;
  await withSharedOperation(async()=>{
    if(await db.pendingSales.count())throw Error("未同期の会計を同期してから操作してください");
    await stageSettingsSave(row,scope);
    try{
      if(!scope.current())throw new SettingsSaveUncertain();
      const lifecycle=capturePageLifecycle();
      const current=()=>scope.current()&&!pageLifecycleEnded(lifecycle);
      // New servers can keep existing authoritative QR bytes on name-only edits.
      // Never infer this support from a version or send it to an older API.
      const unchangedImage=value&&initial&&value.src===initial.src&&useShared.getState().account?.targetedPayment===true;
      const requestValue=unchangedImage?{...value,src:undefined}:value;
      const result=await api<unknown>("payment",{id:method,value:requestValue},scope.store,20000,undefined,scope.token);
      if(!current())throw new SettingsSaveUncertain();
      try{published=await publishConfirmedPayment(db,result,value,method,{...scope,role:"owner",current},()=>clearPendingSettings(row,scope));}
      catch{throw new SettingsSaveUncertain();}
    }catch(error){
      if(error instanceof SharedNetworkError||error instanceof SettingsSaveUncertain||isNavigationInterruption(error)||requiresOperationRecovery(error))throw new SettingsSaveUncertain();
      if(!pending)await clearPendingSettings(row,scope);
      throw error;
    }
  });
  if(published){scheduleMutationRefresh();return;}
  // Even a successful legacy HTTP response is not proof the new QR is in the
  // same authorized completed snapshot; do not confirm from an old cache.
  const result=await confirmPaymentQr(method).catch(error=>{if(error instanceof SettingsSaveConflict)throw error;throw new SettingsSaveUncertain();});
  if(!result.saved)throw new SettingsSaveUncertain();
}

export async function inspectPaymentConflict(method:string){
  const scope=await captureSettingsOwner(),row=await readPendingSettings(paymentPendingId(method),scope);
  if(row?.kind!=="payment")throw new SettingsSaveUncertain();
  const actual=await authoritativePayment(method,scope);
  if(samePayment(actual,row.value)||samePayment(actual,row.initial))throw new SettingsSaveUncertain();
  return {operationId:row.operationId,actual};
}
export async function discardPaymentConflict(method:string,shown:Awaited<ReturnType<typeof inspectPaymentConflict>>){
  const scope=await captureSettingsOwner(),actual=await authoritativePayment(method,scope);
  return withSharedOperation(async()=>{
    const row=await readPendingSettings(paymentPendingId(method),scope);
    if(row?.kind!=="payment"||row.operationId!==shown.operationId||samePayment(actual,row.value)||samePayment(actual,row.initial)||!samePayment(actual,shown.actual))throw new SettingsSaveUncertain();
    const current=await db.paymentQrs.get(method);
    if(!samePayment(current,actual))throw new SettingsSaveUncertain();
    await clearPendingSettings(row,scope);
    return actual;
  });
}
