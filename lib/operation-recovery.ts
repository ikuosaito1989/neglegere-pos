import {create} from "zustand";
import {publicErrorMessage} from "./public-error";
import {publicBusinessMessages} from "./public-error-messages";

const generic="操作を完了できませんでした。もう一度お試しください。";
const recoveryNames=new Set(["ProductSaveUncertain","SettingsSaveUncertain","SettingsSaveConflict","SharedNetworkError","UnknownError","TransactionInactiveError","DatabaseClosedError","AbortError","TypeError","NetworkError","TimeoutError"]);
type Recovery={message:string;retry?:()=>Promise<void>;back?:()=>void};
export const useOperationRecovery=create(()=>({recovery:undefined as Recovery|undefined}));
export function closeOperationRecovery(){useOperationRecovery.setState({recovery:undefined});}
export function recoverOperation(error:unknown,retry?:()=>Promise<void>,back?:()=>void){
  const message=publicErrorMessage(error);
  useOperationRecovery.setState({recovery:{message,retry,back}});
}
export function requiresOperationRecovery(error:unknown){
  const message=publicErrorMessage(error);
  if(error&&typeof error==="object"){
    const e=error as {name?:string;message?:string;constructor?:{name?:string}};
    if(e.name==="ZodError")return false;
    if(recoveryNames.has(e.name??"")||recoveryNames.has(e.constructor?.name??""))return true;
    if(typeof e.message==="string"&&publicBusinessMessages.has(e.message))return false;
  }
  return message===generic;
}
