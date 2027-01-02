import {dismissCenteredDialog} from "../lib/dialog-dismiss";
import { native } from "../lib/platform";
import { LoadingOverlay } from "./loading-overlay";
import { startLoading,useVisibleLoading,yieldToBrowser } from "../lib/loading";
import {prepareNavigation} from "../lib/navigation-preparation";
import { shareCancelled } from "../lib/invite";
import { publicErrorMessage, reportPublicError } from "../lib/public-error";
import { isNavigationInterruption } from "../lib/page-lifecycle";
import {useUnsavedGuard} from "./unsaved-guard";
import {RequiredMark, RequiredLegend, ActionReason} from "./required-field";
import { formatProductNumber } from "../lib/product-number";
import { Pencil,ReceiptText,ChevronRight,Printer,Share,X } from "lucide-react";
import { useEffect,useLayoutEffect,useRef,useState } from "react";
import { flushSync } from "react-dom";
import { includedTax,saleLines } from "../lib/sales";
import { type Line,yen,download } from "../lib/store";
import { Button } from "./button";
import { defaultReceiptFields,receiptBreakdown,receiptDate,receiptFields,type ReceiptFields,type ReceiptSnapshot } from "../lib/receipt-model";
import { captureReceiptScope,issueReceipt,readReceipt,receiptScopeCurrent,receiptStoreName,receiptDefault,saveReceiptIssuer,forgetReceiptIssuer,type ReceiptScope } from "../lib/receipts";
import { receiptPdf } from "../lib/receipt-pdf";
export type ReceiptChoice={checkoutId:string;fields:ReceiptFields;scope:ReceiptScope};
export type ReceiptRequest={saleId:string;fields?:ReceiptFields;scope:ReceiptScope;prepared?:{snapshot:ReceiptSnapshot;fields:ReceiptFields}};
export function prepareReceipt(request:ReceiptRequest,open:(r:ReceiptRequest)=>void){
 return prepareNavigation("receipt:"+request.saleId,async()=>{const snapshot=await readReceipt(request.scope,request.saleId);const fields=snapshot.fields??request.fields??await receiptDefault(request.scope,snapshot.storeName);return {snapshot,fields};},prepared=>open({...request,prepared}),()=>receiptScopeCurrent(request.scope),false);
}
function Fields({value,change,scope,locked=false}:{value:ReceiptFields;change:(v:ReceiptFields)=>void;scope?:ReceiptScope;locked?:boolean}){
 const [presetStatus,setPresetStatus]=useState("");
 async function saveIssuer(){if(!scope)return;try{await saveReceiptIssuer(scope,value);setPresetStatus("発行者情報をこの端末に保存しました");}catch{setPresetStatus("発行者名・登録番号・店舗を確認してください");}}
 async function removeIssuer(){if(!scope)return;try{await forgetReceiptIssuer(scope);setPresetStatus("保存済みの発行者情報を削除しました");}catch{setPresetStatus("店舗を確認してください");}}
 const set=(key:keyof ReceiptFields,next:string)=>change({...value,[key]:next});
 return <div className="stack receipt-fields">
  {!locked&&<RequiredLegend />}
  <label>宛名<input value={value.recipient} maxLength={100} placeholder="お客様のお名前" disabled={locked} onChange={e=>set("recipient",e.target.value)}/></label>
  <label>但し書き<input value={value.purpose} maxLength={100} disabled={locked} onChange={e=>set("purpose",e.target.value)}/></label>
  <label><span>発行者名 {!locked&&<RequiredMark />}</span><input aria-required={!locked} value={value.issuer} maxLength={Math.max(100,value.issuer.length)} disabled={locked} onChange={e=>set("issuer",e.target.value)}/></label>
  <details><summary>発行者の追加情報</summary>
   <label>住所<input value={value.address} maxLength={180} disabled={locked} onChange={e=>set("address",e.target.value)}/></label>
   <label>電話番号<input value={value.phone} maxLength={40} disabled={locked} onChange={e=>set("phone",e.target.value)}/></label>
   <label>登録番号<input value={value.registration} maxLength={14} disabled={locked} placeholder="Tから始まる13桁" onChange={e=>set("registration",e.target.value)}/></label>
   <small>登録番号を入力するだけで、適格請求書の要件を満たすことを保証するものではありません。</small>
  </details>
  {scope&&!locked&&<><div className="row"><Button type="button" variant="outline" onClick={()=>void saveIssuer()}>発行者情報を保存</Button><Button type="button" variant="ghost" onClick={()=>void removeIssuer()}>保存を解除</Button></div><small>発行者情報のみ、同じ店舗・利用者の次回発行に使用します（この端末内）。店舗情報を設定済みの場合は店舗情報が優先されます。</small>{presetStatus&&<small role="status">{presetStatus}</small>}</>}
  <div className="row" aria-label="発行する書類">
   <Button variant={value.kind==="receipt"?"default":"outline"} aria-pressed={value.kind==="receipt"} disabled={locked} onClick={()=>set("kind","receipt")}>領収書</Button>
   <Button variant={value.kind==="itemized"?"default":"outline"} aria-pressed={value.kind==="itemized"} disabled={locked} onClick={()=>set("kind","itemized")}>明細レシート</Button>
  </div>
 </div>;
}
function Sample({cart,subtotal,total,shop,date}:{cart:Line[];subtotal:number;total:number;shop:string;date:string}){
 const amounts=new Map<number,number>();
 for(const {p,net} of saleLines(cart,subtotal,total))amounts.set(p.taxRate??0,(amounts.get(p.taxRate??0)??0)+net);
 return <div className="stack">
  <div className="relative text-center"><h2 className="tracking-widest">領収書</h2><span className="absolute top-0 right-0 rounded border px-2 text-sm text-[var(--red)]">見本</span></div>
  <div className="flex items-center gap-2 text-sm"><mark className="inline-flex items-center gap-1"><Pencil size={14} aria-hidden="true"/>黄色の部分を紙に記入</mark></div>
  <div className="text-right"><mark>{date}</mark></div>
  <div className="flex items-center gap-2 border-b pb-1"><mark className="flex-1 text-center">宛名（お客様のお名前）</mark>様</div>
  <strong className="border-b py-2 text-center text-3xl"><mark>{yen(total)}－</mark></strong>
  <div>但し　<mark>商品代として</mark></div><div>上記正に領収いたしました。</div>
  <div className="rounded-lg border border-[var(--line)] p-3 text-sm"><b>内訳</b>
   {[...amounts].sort(([a],[b])=>b-a).map(([rate,value])=><div key={rate} className="py-1.5 not-last:border-b border-[var(--line)]"><div className="between"><span>{rate?rate+"％対象（税込）":"税設定なし"}</span><mark>{yen(value)}</mark></div>{rate>0&&<div className="between text-[var(--sub)]"><span>内消費税額</span><mark>{yen(includedTax(value,rate))}</mark></div>}</div>)}
  </div><b className="text-right wrap-anywhere"><mark>{shop}</mark></b>
 </div>;
}
export function ReceiptPreview({cart,subtotal,total,checkoutId,choice,onChoice,enabled}:{cart:Line[];subtotal:number;total:number;checkoutId:string;choice?:ReceiptChoice;onChoice:(v?:ReceiptChoice)=>void;enabled:boolean}){
 const dialog=useRef<HTMLDialogElement>(null),[fields,setFields]=useState<ReceiptFields>(()=>defaultReceiptFields(""));
 const [scope,setScope]=useState<ReceiptScope>(),[opened,setOpened]=useState(false),[sample,setSample]=useState(false),[error,setError]=useState(""),[sampleDate,setSampleDate]=useState("");
 const baseline=useRef(""), sampleOrigin=useRef<number|undefined>(undefined);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!opened||!node?.open)return;
  const top=!sample&&sampleOrigin.current!==undefined?sampleOrigin.current:0;
  if(!sample)sampleOrigin.current=undefined;
  node.querySelector<HTMLElement>("h2")?.focus({preventScroll:true});node.scrollTop=top;
 },[opened,sample]);
 const guard=useUnsavedGuard(()=>opened&&JSON.stringify(fields)!==baseline.current?JSON.stringify(fields):undefined);
 async function open(){
  if(dialog.current?.open)return;
  let current:ReceiptScope|undefined;
  let initial=defaultReceiptFields(receiptStoreName());
  try{current=captureReceiptScope();initial=await receiptDefault(current,receiptStoreName());if(!receiptScopeCurrent(current))return;}catch{current=undefined;}
  if(!dialog.current||dialog.current.open)return;
  const starting=choice?.checkoutId===checkoutId&&receiptScopeCurrent(choice.scope)?choice.fields:initial;
  flushSync(()=>{sampleOrigin.current=undefined;setScope(current);setOpened(true);setSampleDate(receiptDate(Date.now()));
    baseline.current=JSON.stringify(starting);setFields(starting);setSample(false);setError("");});
  dialog.current?.showModal();dialog.current?.scrollTo(0,0);
 }
 function submit(){try{if(!scope||!receiptScopeCurrent(scope))throw Error("店舗または接続状態を確認してください");onChoice({checkoutId,fields:receiptFields.parse(fields),scope});dialog.current?.close();}catch(e){if(isNavigationInterruption(e))return;reportPublicError(e);setError(publicErrorMessage(e,"発行者情報を確認してください"));}}
 const selected=choice?.checkoutId===checkoutId;
 return <>
  <Button variant="ghost" className="payment-option-row" aria-haspopup="dialog" onClick={()=>void open()}><ReceiptText size={19} aria-hidden="true"/><span className="payment-option-label">領収書（見本・発行）</span>{selected&&<span className="receipt-selected">発行予定</span>}<ChevronRight className="payment-option-chevron" size={17} aria-hidden="true"/></Button>
  <dialog className="receipt-preview receipt-editor" ref={dialog} aria-label={sample?"領収書の見本":"領収書"} onClose={()=>{setOpened(false);setSample(false);setError("");}} onCancel={e=>{e.preventDefault();guard(()=>dismissCenteredDialog(dialog.current));}}> {opened&&<>
   <div className="between"><h2 tabIndex={-1}>{sample?"手書き用の見本":"領収書"}</h2><Button size="icon" variant="ghost" aria-label="閉じる" onClick={()=>guard(()=>dismissCenteredDialog(dialog.current))}><X/></Button></div>
   {sample?<><Sample cart={cart} subtotal={subtotal} total={total} shop={receiptStoreName()} date={sampleDate}/><Button variant="outline" className="mt-4 w-full" onClick={()=>setSample(false)}>発行内容に戻る</Button></>:<>
    <div className="receipt-summary"><small>会計前・見本　　お会計予定額</small><strong>{yen(total)}</strong><small>金額・日付・税額は会計確定時に反映します</small></div>
    <h3>発行する場合の内容</h3><Fields value={fields} change={setFields} scope={scope}/>
    <Button variant="ghost" className="w-full" onClick={()=>{sampleOrigin.current=dialog.current?.scrollTop??0;setSample(true);}}>今までの手書き用の見本を見る<ChevronRight size={16}/></Button>
    <small>会計完了前に正式な領収書は発行しません。共有店舗はオンラインで会計確定後に発行できます。</small>
    {error&&<p role="alert">{error}</p>}
    <div className="receipt-actions"><Button disabled={!enabled} onClick={submit}>会計完了後に発行する</Button>{selected&&<Button variant="outline" onClick={()=>{onChoice(undefined);dialog.current?.close();}}>発行しない</Button>}<small>選択後はお支払い画面に戻ります。</small></div>
   </>}
  </>}
  </dialog>
 </>;
}
function ReceiptDocument({snapshot,fields}:{snapshot:ReceiptSnapshot;fields:ReceiptFields}){
 const {sale,items}=snapshot;
 return <div className="receipt-paper stack">
  <h2 className="text-center tracking-widest">{fields.kind==="itemized"?"明細レシート":"領収書"}{snapshot.reissued&&"（再発行）"}</h2>
  <small className="text-right">{receiptDate(sale.createdAt)}{snapshot.issuedAt!==undefined&&<><br/>初回発行日 {receiptDate(snapshot.issuedAt)}</>}</small>
  {fields.recipient&&<div className="border-b pb-2 text-center">{fields.recipient} 様</div>}
  <strong className="border-b py-2 text-center text-3xl">{yen(sale.total)}－</strong>
  {fields.purpose&&<div>但し　{fields.purpose}</div>}<div>上記正に領収いたしました。</div>
  <div className="border-y py-2">{receiptBreakdown(items).map(({rate,value,tax})=><div key={rate} className="receipt-tax-row"><div className="between"><span>{rate?rate+"％対象（税込）":"税設定なし"}</span><b>{yen(value)}</b></div>{rate>0&&<div className="between"><small>内消費税額</small><small>{yen(tax)}</small></div>}</div>)}</div>
  <div>お支払い方法：{sale.method}</div>
  {fields.kind==="itemized"&&<div><h3>商品明細</h3>{items.map(l=><div className="receipt-tax-row" key={l.id}><b>{l.productNumber !== undefined ? "No."+formatProductNumber(l.productNumber)+"　" : ""}{l.name}</b><div className="between"><small>{yen(l.price)} × {l.quantity}点 {l.taxRate?l.taxRate+"%対象":"税設定なし"}</small><b>{yen(l.net)}</b></div></div>)}{sale.discount>0&&<div className="between"><span>値引き合計</span><b>{yen(sale.discount)}</b></div>}</div>}
  <div className="text-right wrap-anywhere"><b>{fields.issuer}</b>{fields.address&&<p>{fields.address}</p>}{fields.phone&&<p>電話 {fields.phone}</p>}{fields.registration&&<p>登録番号 {fields.registration}</p>}</div>
 </div>;
}
export function ReceiptIssuance({request,onClose}:{request:ReceiptRequest;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),id=useRef<string>(crypto.randomUUID()),alive=useRef(true);
 const [snapshot,setSnapshot]=useState<ReceiptSnapshot|undefined>(request.prepared?.snapshot),[fields,setFields]=useState<ReceiptFields|undefined>(request.prepared?.fields),[file,setFile]=useState<File>();
 const [editing,setEditing]=useState(!request.fields&&!request.prepared?.snapshot.fields),[error,setError]=useState(""),[busy,setBusy]=useState(false),[issued,setIssued]=useState(false);
 const baseline=useRef(request.prepared?JSON.stringify(request.prepared.fields):""), editOrigin=useRef<number|undefined>(undefined);
 const hasFile=Boolean(file);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node?.open)return;
  const top=editing&&!issued&&editOrigin.current!==undefined?editOrigin.current:0;
  if(editing)editOrigin.current=undefined;
  node.querySelector<HTMLElement>("h2")?.focus({preventScroll:true});node.scrollTop=top;
 },[editing,issued,hasFile]);
 const guard=useUnsavedGuard(()=>fields&&!issued&&!snapshot?.fields&&JSON.stringify(fields)!==baseline.current?JSON.stringify(fields):undefined);
 useEffect(()=>{
  alive.current=true;dialog.current?.showModal();if(dialog.current)dialog.current.scrollTop=0;
  if(!request.prepared)void readReceipt(request.scope,request.saleId).then(async v=>{const initial=v.fields??request.fields??await receiptDefault(request.scope,v.storeName);if(!alive.current||!receiptScopeCurrent(request.scope))return;setSnapshot(v);baseline.current=JSON.stringify(initial);setFields(initial);if(v.fields)setEditing(false);}).catch(e=>{if(isNavigationInterruption(e))return;reportPublicError(e);if(alive.current)setError(publicErrorMessage(e,"確定済み会計を確認できませんでした"));});
  const timer=setInterval(()=>{if(!receiptScopeCurrent(request.scope)){setSnapshot(undefined);setFields(undefined);setFile(undefined);setError("店舗または接続状態が変更されました");}},500);
  return()=>{alive.current=false;clearInterval(timer);};
 },[request]);
 const valid=fields&&receiptFields.safeParse(fields).success;
 const preparing=useRef(false),sharing=useRef(false);
 const visibleLoading=useVisibleLoading();
 async function prepare(){
  if(!fields||preparing.current||!valid)return;
  preparing.current=true;setBusy(true);setError("");
  const stop=startLoading("領収書PDFを作成中…","dialog");
  let confirmed:ReceiptSnapshot|undefined;
  try{
   const result=await issueReceipt(request.scope,request.saleId,fields,id.current);
   if(!alive.current||!receiptScopeCurrent(request.scope))return;
   confirmed=result;
   await yieldToBrowser();
   const pdf=await receiptPdf(result,fields);if(alive.current&&receiptScopeCurrent(request.scope))flushSync(()=>{setSnapshot(result);setIssued(true);setEditing(false);setFile(pdf);});
  }catch(e){if(isNavigationInterruption(e))return;reportPublicError(e);if(alive.current&&receiptScopeCurrent(request.scope))flushSync(()=>{if(confirmed){setSnapshot(confirmed);setIssued(true);setEditing(false);}setError(publicErrorMessage(e,"領収書を作成できませんでした"));});}
  finally{preparing.current=false;if(alive.current)flushSync(()=>setBusy(false));stop();}
 }
 function ensure(){if(!receiptScopeCurrent(request.scope)){setError("店舗を確認してください");return false;}return true;}
 async function share(){
  if(!file||sharing.current||!ensure())return;
  sharing.current=true;
  try{if(native){await native.shareFile(file,file.name);return;}if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return;}download(file,file.name);}catch(e){if(!shareCancelled(e))setError("PDFを共有できませんでした。保存して共有してください");}finally{sharing.current=false;}
 }
 function print(){
  if(!file||!ensure())return;
  if(native||(navigator as Navigator&{standalone?:boolean}).standalone){void share();return;}
  const url=URL.createObjectURL(file),viewer=window.open(url,"_blank");
  if(!viewer){URL.revokeObjectURL(url);download(file,file.name);setError("保存したPDFを開き、印刷してください");return;}
  try{viewer.opener=null;}catch{}
  setTimeout(()=>URL.revokeObjectURL(url),10*60_000);
 }
 return <dialog ref={dialog} className="receipt-preview receipt-editor" aria-label="領収書の発行" onClose={onClose} onCancel={e=>{e.preventDefault();if(!busy)guard(()=>dismissCenteredDialog(dialog.current));}}>
  <div inert={busy} className="receipt-issuance-content"><div className="between"><h2 tabIndex={-1}>領収書の発行</h2><Button size="icon" variant="ghost" aria-label="閉じる" disabled={busy} onClick={()=>guard(()=>dismissCenteredDialog(dialog.current))}><X/></Button></div>
  {snapshot&&fields?<>{editing?<><div className="receipt-summary"><small>会計済み</small><strong>{yen(snapshot.sale.total)}</strong></div>{snapshot.issuedAt!==undefined&&!snapshot.fields&&<p>発行済みです。別の端末などで入力した場合は初回と同じ内容を入力してください。宛名等は端末内にのみ保存します。</p>}<Fields value={fields} change={setFields} locked={issued} scope={request.scope}/><div className="receipt-actions"><ActionReason id="receipt-fields-reason" reason={!valid&&(!fields.issuer.trim()?"発行者名を入力してください。":"発行内容を確認してください。")}/><Button aria-describedby={!valid?"receipt-fields-reason":undefined} className="w-full" disabled={!valid} onClick={()=>{editOrigin.current=dialog.current?.scrollTop??0;setEditing(false);}}>プレビューへ</Button></div></>:<>
   <small>会計済み　実際の領収書を発行できます。</small><ReceiptDocument snapshot={snapshot} fields={fields}/>
   {!issued&&!snapshot.fields&&<Button variant="ghost" onClick={()=>setEditing(true)}>発行内容を編集する</Button>}{snapshot.issuedAt!==undefined&&!issued&&<p>再発行する場合は初回と同じ内容で発行します。</p>}
   <div className="receipt-actions">{file?<><div className="row"><Button variant="outline" onClick={print}><Printer size={17}/>印刷</Button><Button onClick={()=>void share()}><Share size={17}/>PDF保存・共有</Button></div><small>閉じれば元の画面に戻ります。</small></>:<><ActionReason id="receipt-pdf-reason" reason={!busy&&!valid&&"発行内容を確認してください。"}/><Button aria-describedby={!busy&&!valid?"receipt-pdf-reason":undefined} disabled={busy||!valid} onClick={()=>void prepare()}>{busy?"作成中…":issued?"PDFを作成し直す":snapshot.issuedAt!==undefined?"再発行してPDFを作成":"発行してPDFを作成"}</Button></>}</div>
  </>}</>:!error?<p role="status">会計内容を確認中…</p>:null}{error&&<p role="alert">{error}</p>}
  </div>{busy&&visibleLoading?.presentation==="dialog"&&<LoadingOverlay label={visibleLoading.label}/>}
 </dialog>;
}
