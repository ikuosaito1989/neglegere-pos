import {captureReportScope} from "./report-read";
import {remoteId,useShared} from "./shared";
import {sessionHash} from "./shared-offline";
import {parseGenericFormat,type GenericCsvFormat} from "./generic-accounting-csv";

export const sharedAccountingPresetPrefix="pos.accountingCsv.shared:";
type ReportScope=ReturnType<typeof captureReportScope>;
export async function accountingPresetKey(scope:ReportScope){
  scope.guard();
  const store=remoteId;
  if(!store)return "pos.accountingCsv.local:"+encodeURIComponent(scope.database.name);
  const token=localStorage.getItem("pos.session"),role=useShared.getState().active?.role;
  if(!token||(role!=="owner"&&role!=="staff"))throw Error("店舗または権限を確認してください");
  const digest=await sessionHash(token);scope.guard();
  return sharedAccountingPresetPrefix+encodeURIComponent(store)+":"+role+":"+digest;
}
export function readAccountingPreset(key:string,scope:ReportScope){
  scope.guard();
  let value:GenericCsvFormat|undefined;
  try{value=parseGenericFormat(JSON.parse(localStorage.getItem(key)??"null"));}catch{/* unavailable/corrupt preferences must not block export */}
  scope.guard();return value;
}
export function writeAccountingPreset(key:string,scope:ReportScope,format:GenericCsvFormat|undefined){
  scope.guard();
  try{
    if(format){const safe=parseGenericFormat(format);if(!safe)throw Error("invalid");localStorage.setItem(key,JSON.stringify(safe));}
    else localStorage.removeItem(key);
  }catch{throw Error("形式を端末に保存できませんでした。空き容量を確認してください。");}
  scope.guard();
}
