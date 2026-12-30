import type {JournalEntry,JournalSettings,JournalSide} from "./accounting-journal";
import {genericCsvRows,genericDefaults,type GenericCsvFormat} from "./generic-accounting-csv";

const mfHeader=["取引No","取引日","借方勘定科目","借方補助科目","借方部門","借方取引先","借方税区分","借方インボイス","借方金額(円)","借方税額","貸方勘定科目","貸方補助科目","貸方部門","貸方取引先","貸方税区分","貸方インボイス","貸方金額(円)","貸方税額","摘要","仕訳メモ","タグ","MF仕訳タイプ","決算整理仕訳","作成日時","作成者","最終更新日時","最終更新者"];
const freeeHeader=["[表題行]","日付","伝票番号","借方勘定科目","借方補助科目","借方金額","借方内税/外税","借方税額","借方税区分","貸方勘定科目","貸方補助科目","貸方金額","貸方内税/外税","貸方税額","貸方税区分","摘要"];
const kinds={sale:"売上",void:"会計取消",refund:"返品","refund-cancel":"返品取消"};
type Field=string|number;
const quote=(value:Field)=>'"'+String(value).replaceAll('"','""')+'"';
function hash(text:string){let h=2166136261;for(let i=0;i<text.length;i++){h=Math.imul(h^text.charCodeAt(i),16777619);}return h>>>0;}
function numberFor(id:string,used:Set<number>,max:number){
  let number=hash(id)%max+1;
  if(used.size>=max)throw Error("仕訳件数が上限を超えています。期間を分けてください");
  while(used.has(number))number=number%max+1;used.add(number);return number;
}
function note(e:JournalEntry,n:number){return "ぽす "+kinds[e.kind]+" "+(e.id.startsWith("D-")?"日別 "+e.date+" No."+n:e.id);}
function mfSide(s:JournalSide):Field[]{return [s.account,s.sub,"","",s.taxCode,"",s.gross,0];}
function freeeSide(s:JournalSide):Field[]{return [s.account,s.sub,s.gross,"内税",s.tax,s.taxCode];}
let sjisMap:Map<string,number[]>|undefined;
function sjisMapping(){
  if(sjisMap)return sjisMap;
  const map=new Map<string,number[]>(),decoder=new TextDecoder("shift_jis",{fatal:true});
  function add(bytes:number[]){
    try{const text=decoder.decode(Uint8Array.from(bytes));if([...text].length===1&&!map.has(text))map.set(text,bytes);}catch{/* unmapped code */}
  }
  for(let n=0;n<=0x7f;n++)add([n]);
  for(let n=0xa1;n<=0xdf;n++)add([n]);
  for(let high=0x81;high<=0xfc;high++){
    if(high>0x9f&&high<0xe0)continue;
    for(let low=0x40;low<=0xfc;low++)if(low!==0x7f)add([high,low]);
  }
  return sjisMap=map;
}
export function encodeAccountingSjis(text:string){
  const map=sjisMapping(),bytes=new Uint8Array(text.length*2);let offset=0;
  for(const c of text){const part=map.get(c);if(!part)throw Error("Shift-JISで保存できない文字があります。科目名を確認してください");bytes.set(part,offset);offset+=part.length;}
  return bytes.slice(0,offset);
}
function yayoiField(s:string,max:number){if(encodeAccountingSjis(s).length>max)throw Error("弥生の科目名または税区分が長すぎます。出力設定を確認してください");return s;}
function yayoiSide(s:JournalSide):Field[]{
  if(s.gross>99_999_999_999||s.tax>99_999_999_999)throw Error("弥生の金額上限を超えています。会計単位で出力してください");
  return [yayoiField(s.account,24),yayoiField(s.sub,24),"",yayoiField(s.taxCode,32),s.gross,s.tax];
}
export function journalCsvRows(entries:readonly JournalEntry[],settings:JournalSettings,generic:GenericCsvFormat=genericDefaults()):Field[][]{
  if(settings.format==="generic")return genericCsvRows(entries,generic);
  const result:Field[][]=settings.format==="mf"?[mfHeader]:settings.format==="freee"?[freeeHeader]:[];
  const used=new Set<number>();
  for(const e of entries){
    const n=numberFor(e.id,used,settings.format==="yayoi"?999999:999999999);
    const date=e.date.replaceAll("-","/"),desc=note(e,n);
    const sum=(side:"debit"|"credit")=>e.rows.reduce((total,row)=>total+row[side].gross,0);
    if(!Number.isSafeInteger(sum("debit"))||sum("debit")!==sum("credit"))throw Error("仕訳の貸借金額が一致しません");
    for(const [i,row] of e.rows.entries()){
      if(settings.format==="mf"){
        result.push([n,date,...mfSide(row.debit),...mfSide(row.credit),desc,"","","","","","","",""]);
      }else if(settings.format==="freee"){
        result.push(["[明細行]",date,n,...freeeSide(row.debit),...freeeSide(row.credit),desc]);
      }else{
        const multiple=e.rows.length>1,flag=!multiple?2000:i===0?2110:i===e.rows.length-1?2101:2100;
        const text=yayoiField(desc,64);
        result.push([flag,n,"",date,...yayoiSide(row.debit),...yayoiSide(row.credit),text,"","",multiple?3:0,"","","","","no"]);
      }
    }
  }
  const expected=settings.format==="mf"?27:settings.format==="freee"?16:25;
  if(result.some(row=>row.length!==expected))throw Error("CSVの列数が合いません");
  return result;
}
export function accountingCsv(entries:readonly JournalEntry[],settings:JournalSettings,generic:GenericCsvFormat=genericDefaults()){
  const rows=journalCsvRows(entries,settings,generic);
  if(settings.format==="generic"){
    const text=rows.map(row=>row.map(value=>typeof value==="number"?String(value):quote(value)).join(",")).join("\r\n")+(rows.length?"\r\n":"");
    if(generic.encoding==="sjis"){
      try{return new Blob([encodeAccountingSjis(text)],{type:"text/csv;charset=shift_jis"});}
      catch{throw Error("Shift-JISで保存できない文字があります。列名・科目名を確認するかUTF-8を選んでください。");}
    }
    return new Blob([generic.encoding==="utf8-bom"?"\ufeff":"",text],{type:"text/csv;charset=utf-8"});
  }
  const text=rows.map(row=>row.map(quote).join(",")).join("\r\n")+"\r\n";
  return settings.encoding==="sjis"?new Blob([encodeAccountingSjis(text)],{type:"text/csv;charset=shift_jis"}):new Blob([text],{type:"text/csv;charset=utf-8"});
}
