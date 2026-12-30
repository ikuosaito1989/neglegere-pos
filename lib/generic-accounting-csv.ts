import {reversal,type JournalEntry,type JournalSide} from "./accounting-journal";

export const genericFields=[
  ["date","取引日","取引日",true],
  ["voucher","伝票番号","伝票番号",true],
  ["debitAccount","借方勘定科目","借方勘定科目",true],
  ["debitSub","借方補助科目","借方補助科目",false],
  ["debitGross","借方金額（税込）","借方金額（税込）",true],
  ["debitTaxCode","借方税区分","借方税区分",false],
  ["debitRate","借方税率","借方税率",false],
  ["debitTax","借方税額","借方税額",false],
  ["creditAccount","貸方勘定科目","貸方勘定科目",true],
  ["creditSub","貸方補助科目","貸方補助科目",false],
  ["creditGross","貸方金額（税込）","貸方金額（税込）",true],
  ["creditTaxCode","貸方税区分","貸方税区分",false],
  ["creditRate","貸方税率","貸方税率",false],
  ["creditTax","貸方税額","貸方税額",false],
  ["description","摘要","摘要",false],
  ["transaction","取引ID（集計時は集計ID）","取引ID",false],
] as const;
export type GenericField=typeof genericFields[number][0];
export type GenericColumn={field:GenericField;name:string};
export type GenericCsvFormat={columns:GenericColumn[];header:boolean;encoding:"utf8-bom"|"utf8"|"sjis";date:"slash"|"iso"|"compact";name:string};
export const genericDefaults=():GenericCsvFormat=>({columns:genericFields.map(([field,,name])=>({field,name})),header:true,encoding:"utf8-bom",date:"slash",name:""});
export const genericField=(field:GenericField)=>genericFields.find(row=>row[0]===field)!;
export const requiredGenericField=(field:GenericField)=>genericField(field)?.[3]===true;
export const genericColumnError="列名は1〜60文字で、重複しない名前を入力してください。数式や制御文字は使用できません。";
export const genericRequiredError="取引日・伝票番号・借方と貸方の勘定科目・金額は必要です。";
const formula=(value:string)=>/^[=+\-@]/u.test(value.normalize("NFKC").replace(/^[\s\p{Cf}]+/u,""));
const unsafe=(value:string)=>formula(value)||/[\p{Cc}\p{Cf}]/u.test(value);
function safeLabel(value:unknown,max:number,optional=false):value is string{
  return typeof value==="string"&&value===value.trim()&&(optional||!!value)&&[...value].length<=max&&!unsafe(value);
}
export function genericFormatError(raw:unknown):string|undefined{
  if(!raw||typeof raw!=="object")return genericRequiredError;
  const f=raw as GenericCsvFormat;
  if(!Array.isArray(f.columns)||f.columns.length>genericFields.length)return genericRequiredError;
  if(f.columns.some(c=>!c||!genericFields.some(([field])=>field===c.field)))return genericRequiredError;
  const fields=new Set(f.columns.map(c=>c.field));
  if(fields.size!==f.columns.length||genericFields.some(([field,,,required])=>required&&!fields.has(field)))return genericRequiredError;
  if(f.columns.some(c=>!safeLabel(c.name,60))||new Set(f.columns.map(c=>c.name.normalize("NFKC").toLocaleLowerCase("ja-JP"))).size!==f.columns.length)return genericColumnError;
  if(!safeLabel(f.name,60,true))return "設定名は60文字以内で入力してください。数式や制御文字は使用できません。";
  if(typeof f.header!=="boolean"||!["utf8-bom","utf8","sjis"].includes(f.encoding)||!["slash","iso","compact"].includes(f.date))return "ファイル設定を確認してください。";
}
export function parseGenericFormat(raw:unknown):GenericCsvFormat|undefined{
  if(genericFormatError(raw))return;
  const f=raw as GenericCsvFormat;
  return {columns:f.columns.map(({field,name})=>({field,name})),header:f.header,encoding:f.encoding,date:f.date,name:f.name};
}
export function moveGenericColumn(columns:GenericColumn[],from:number,to:number){
  if(from===to||from<0||to<0||from>=columns.length||to>=columns.length)return columns;
  const next=columns.slice();next.splice(to,0,...next.splice(from,1));return next;
}
const kinds={sale:"売上",void:"会計取消",refund:"返品","refund-cancel":"返品取消"};
export type GenericCell=string|number;
function safeCell(value:GenericCell):GenericCell{
  if(typeof value==="number"){if(!Number.isSafeInteger(value))throw Error("金額を確認してください");}
  else if(formula(value))throw Error("CSVに数式として解釈される値があります。");
  return value;
}
const dateText=(date:string,format:GenericCsvFormat["date"])=>format==="slash"?date.replaceAll("-","/"):format==="compact"?date.replaceAll("-",""):date;
function entryValues(entry:JournalEntry,row:JournalEntry["rows"][number],format:GenericCsvFormat):Record<GenericField,GenericCell>{
  const voucher="POS-"+entry.id;
  function side(s:JournalSide,rate:GenericCell){return [s.account,s.sub,s.gross,s.taxCode,rate,s.tax] as const;}
  const [debitAccount,debitSub,debitGross,debitTaxCode,debitRate,debitTax]=side(row.debit,reversal(entry.kind)?row.rate:"");
  const [creditAccount,creditSub,creditGross,creditTaxCode,creditRate,creditTax]=side(row.credit,reversal(entry.kind)?"":row.rate);
  return {date:dateText(entry.date,format.date),voucher,debitAccount,debitSub,debitGross,debitTaxCode,debitRate,debitTax,
    creditAccount,creditSub,creditGross,creditTaxCode,creditRate,creditTax,description:"ぽす "+kinds[entry.kind]+(entry.note?"\n"+entry.note:""),transaction:entry.transactionId??entry.id};
}
export function genericCsvRows(entries:readonly JournalEntry[],format:GenericCsvFormat):GenericCell[][]{
  const error=genericFormatError(format);if(error)throw Error(error);
  const result:GenericCell[][]=format.header?[format.columns.map(c=>c.name)]:[];
  const seen=new Set<string>();
  for(const entry of entries){
    const debit=entry.rows.reduce((n,row)=>n+row.debit.gross,0),credit=entry.rows.reduce((n,row)=>n+row.credit.gross,0);
    if(!Number.isSafeInteger(debit)||debit!==credit)throw Error("仕訳の貸借金額が一致しません");
    if(seen.has(entry.id))throw Error("会計・返品番号が重複しています");seen.add(entry.id);
    for(const row of entry.rows){const values=entryValues(entry,row,format);result.push(format.columns.map(c=>safeCell(values[c.field])));}
  }
  return result;
}
