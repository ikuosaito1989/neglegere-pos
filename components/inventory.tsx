import {useRetainedBackScreen} from "./use-retained-back-screen";
import {ActionReason,RequiredMark} from "./required-field";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Info, RotateCcw } from "lucide-react";
import { flushSync } from "react-dom";
import {db,type Product } from "../lib/db";
import {useLiveQuery} from "dexie-react-hooks";
import {
  adjustInventory, inventoryHistory, loadInventoryDraft, saveInventoryDraft,
  InventoryAdjustmentUncertain,
  type InventoryChangeInput, type InventoryDraft, type InventoryMovement,
} from "../lib/inventory";
import { formatProductNumber } from "../lib/product-number";
import { createProductSearch } from "../lib/product-search";
import { startLoading } from "../lib/loading";
import { detailTransition } from "../lib/detail-transition";
import { prepareNavigation } from "../lib/navigation-preparation";
import { discardDetailScroll,scrollToPageTop } from "../lib/scroll";
import { fail, notify } from "../lib/store";
import { BackHeading } from "./back-heading";
import { Button } from "./button";
import { ClearableInput } from "./clearable-input";
import { Paginated } from "./paginated";
import { Scanner } from "./scanner";
import { confirmAction } from "./confirmation-dialog";
import {RelatedProductResults,useProductSemanticSearch} from "./product-semantic-search";
import { useProductSearchQuery } from "./product-search-query";
import { readingAliases, readingResultCount, readingSearchStatus, ReadingSearchFeedback, useProductReadings } from "./product-reading-context";
import { SearchFocusHeader, useSearchFocus } from "./search-focus";
import { useUnsavedGuard } from "./unsaved-guard";
import "./inventory.css";

type Mode = "stocktake" | "adjustment" | "history";
type HistoryPage = Awaited<ReturnType<typeof inventoryHistory>>;
type Cursor = HistoryPage["nextCursor"];
const maxStock = 99_999_999;
const maxBatch = 500;
const historyLimit = 20;
const tabs: { id: Mode; label: string }[] = [
  {id:"stocktake",label:"棚卸し"},
  {id:"adjustment",label:"入荷・調整"},
  {id:"history",label:"変更履歴"},
];
const reasonLabels: Record<string,string> = {
  receipt:"入荷",damage:"破損",lost:"紛失",other:"その他の修正",stocktake:"棚卸し",
};
const kindLabels: Record<string,string> = {
  create:"商品登録",edit:"商品編集",delete:"商品削除",csv:"CSV取込",checkout:"会計",
  returnProducts:"返品",cancelRefund:"返品取消",cancel:"会計取消",stocktake:"棚卸し",
  receipt:"入荷",adjustment:"在庫調整",
};
const number = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("ja-JP");
const difference = (before:number|null,after:number|null) => before==null||after==null?null:after-before;
const signed = (n:number|null|undefined) => n == null?"—": n>0?"+"+number(n):number(n);
function parseCount(value:string) {
  const normalized=value.normalize("NFKC");
  return /^[0-9]{1,8}$/.test(normalized) ? Number(normalized) : undefined;
}
function isAdjustment(draft?:InventoryDraft) {
  return Boolean(draft?.lines.some(line=>line.kind!=="stocktake"));
}
function makeDraft(lines:InventoryChangeInput[]):InventoryDraft|undefined {
  if (!lines.length) return undefined;
  return { operationId:crypto.randomUUID(), lines, updatedAt:Date.now() };
}
function changed(product:Product|undefined, line:InventoryChangeInput) {
  return !product || product.deleted || product.stock===null ||
    product.stock!==line.expectedStock || product.updatedAt!==line.expectedUpdatedAt;
}
function ProductTitle({product}:{product:Product|undefined}) {
  return <span className="inventory-product-name">
    <strong>{product?.name??"商品を確認できません"}</strong>
    {product?.productNumber!==undefined&&<small>No.{formatProductNumber(product.productNumber)}</small>}
  </span>;
}
function Delta({value}:{value:number|null}) {
  return <strong className="inventory-delta" data-negative={value!==null&&value<0||undefined} data-positive={value!==null&&value>0||undefined}>{signed(value)}</strong>;
}
function InventorySearch({products,children,query,setQuery,extra,disabled=false}:{
  products:Product[];query:string;setQuery:(value:string)=>void;
  children:(matches:Product[],finish:()=>void)=>React.ReactNode;extra?:React.ReactNode;disabled?:boolean
}) {
  const {effectiveQuery,pending,compositionEvents}=useProductSearchQuery(query);
  const {attach,finish,onFocus,onBlur,attribute}=useSearchFocus(!disabled);
  const readings=useProductReadings();
  const status=readingSearchStatus(readings,effectiveQuery);
  const search=useMemo(()=>createProductSearch(products,readingAliases(readings.rows)),[products,readings.rows]);
  const matches=useMemo(()=>search.search(effectiveQuery),[search,effectiveQuery]);
  const related=useProductSemanticSearch(products,pending?"":effectiveQuery,matches,!disabled);
  return <div className="inventory-search search-list-wrap search-focus-surface" ref={attach} data-search-focus={attribute}>
    <SearchFocusHeader title="在庫の商品を検索" finish={finish}/>
    <ClearableInput aria-label="在庫商品検索" placeholder="商品名・メモ・番号・コードで検索" type="search"
      value={query} onValueChange={setQuery} disabled={disabled} {...compositionEvents}
      onFocus={onFocus} onBlur={()=>{compositionEvents.onBlur();onBlur();}}/>
    {extra&&<div className="search-focus-hide">{extra}</div>}
    <div className="search-list-toolbar"><small aria-live="polite">{pending?"検索結果を更新中":readingResultCount(matches.length,status)}</small></div>
    {pending?<small role="status">検索中…</small>:<ReadingSearchFeedback status={status}/>}
    <div className="search-focus-results" inert={pending} aria-busy={pending||undefined}>
      {children(matches,finish)}
      {!pending&&<RelatedProductResults rows={related} choose={setQuery}/>}
      {!pending&&status==="ready"&&!matches.length&&<p>{products.length?"該当する商品がありません。":"在庫を管理する商品がありません。"}</p>}
    </div>
  </div>;
}

export function InventoryScreen({products,initialDraft,canWrite,current,onBack}:{
  products:Product[];initialDraft?:InventoryDraft;canWrite:boolean;current:()=>boolean;onBack:()=>void
}) {
  const [mode,setMode]=useState<Mode>(()=>isAdjustment(initialDraft)?"adjustment":"stocktake");
  const [draft,setDraftState]=useState(initialDraft);
  const draftRef=useRef(initialDraft);
  const [review,setReview]=useState(false);
  const [busy,wait]=useState(false);
  const running=useRef(false);
  const [saved,setSaved]=useState(true);
  const [saveFailure,setSaveFailure]=useState(false);
  const saving=useRef<Promise<void>>(Promise.resolve());
  const revision=useRef(0);
  const settledOperations=useRef(new Set<string>());
  const alive=useRef(true);
  const [query,setQuery]=useState("");
  const [highlight,setHighlight]=useState<string>();
  const [selected,setSelected]=useState<string>();
  const [quantity,setQuantity]=useState("");
  const [reason,setReason]=useState<"receipt"|"damage"|"lost"|"other">("receipt");
  const [increase,setIncrease]=useState(true);
  const [history,setHistory]=useState<HistoryPage>();
  const [historyFilter,setHistoryFilter]=useState<{id:string;name:string}>();
  const [historyCursors,setHistoryCursors]=useState<Cursor[]>([]);
  const [historyIndex,setHistoryIndex]=useState(0);
  const [confirmedRows,setConfirmedRows]=useState<Map<string,Product>>(()=>new Map());
  const liveCurrent=useRef(current);
  useEffect(()=>{liveCurrent.current=current;},[current]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const valid=()=>alive.current&&liveCurrent.current();
  const reviewBack=useRetainedBackScreen<HTMLDivElement>(review,()=>canWrite&&valid());
  const tracked=useMemo(()=>products.map(p=>{
    const confirmed=confirmedRows.get(p.id);
    return confirmed&&confirmed.updatedAt>p.updatedAt?confirmed:p;
  }).filter(p=>!p.deleted&&p.stock!==null),[products,confirmedRows]);
  const byId=useMemo(()=>new Map(tracked.map(p=>[p.id,p])),[tracked]);
  const lineMap=useMemo(()=>new Map(draft?.lines.map(line=>[line.productId,line])??[]),[draft]);
  const pending=Boolean(draft?.pending);
  const staleLines=draft?.lines.filter(line=>changed(byId.get(line.productId),line))??[];
  const currentSelected=selected?byId.get(selected):undefined;
  // An unpersisted input still participates in the app-wide navigation guard.
  // A saved stocktake draft survives ordinary tab changes without a prompt.
  const protect=useUnsavedGuard(()=>saveFailure||!saved||(!draft&&quantity)?JSON.stringify([draft,selected,quantity,reason,increase]):undefined);

  const observedDraft=useLiveQuery(async()=>{
    if(!canWrite||!liveCurrent.current())return;
    try{
      const entry=await loadInventoryDraft();
      if(liveCurrent.current())return {entry};
    }catch{/* A failed or revoked read is not proof that the journal disappeared. */}
  },[canWrite]);
  useEffect(()=>{
    if(!observedDraft||running.current||!liveCurrent.current())return;
    const entry=observedDraft.entry;
    if(entry?.pending&&!settledOperations.current.has(entry.operationId)&&
      (!draftRef.current?.pending||draftRef.current.operationId!==entry.operationId)){
      draftRef.current=entry;setDraftState(entry);
      if(review)discardDetailScroll();
      setReview(false);setSaved(true);setSaveFailure(false);
    }
    // A delayed empty LiveQuery may still describe a point before the
    // mutation. Never erase a pending draft from that passive result.
  },[observedDraft,busy,review]);
  function acceptDraft(next:InventoryDraft|undefined) {
    draftRef.current=next;
    setDraftState(next);
  }
  function persist(next:InventoryDraft|undefined) {
    if(!valid()||running.current||draftRef.current?.pending)return;
    acceptDraft(next);setSaved(false);setSaveFailure(false);
    const generation=++revision.current;
    // Preserve keystroke order and check the selected store before *every*
    // queued write. Never dispatch queued input to a new account or store.
    saving.current=saving.current.catch(()=>{}).then(async()=>{
      if(!liveCurrent.current())throw Error("店舗が変更されました。開き直してください");
      await saveInventoryDraft(next);
    }).then(()=>{
      if(alive.current&&generation===revision.current&&liveCurrent.current()){
        setSaved(true);setSaveFailure(false);
      }
    }).catch(async error=>{
      if(alive.current&&generation===revision.current&&liveCurrent.current()){
        const latest=await loadInventoryDraft().catch(()=>undefined);
        if(!alive.current||generation!==revision.current||!liveCurrent.current())return;
        if(latest?.pending){acceptDraft(latest);setSaved(true);setSaveFailure(false);}
        else{setSaveFailure(true);setSaved(false);fail(error);}
      }
    });
  }
  function count(product:Product,value:string) {
    if(!canWrite||!valid()||draftRef.current?.pending||isAdjustment(draftRef.current)||product.stock===null)return;
    const prior=draftRef.current;
    const existing=prior?.lines.find(line=>line.productId===product.id);
    if(existing&&changed(product,existing))return;
    const stock=parseCount(value);
    if(value.trim()&&stock===undefined){notify("0〜99,999,999の整数で入力してください");return;}
    if(!value&& !existing)return;
    if(!existing&&stock!==undefined&&(prior?.lines.length??0)>=maxBatch){notify("一度に確認できるのは500商品です。先に現在の内容を確定してください。");return;}
    const lines=(prior?.lines??[]).filter(line=>line.productId!==product.id);
    if(stock!==undefined)lines.push({productId:product.id,expectedStock:existing?.expectedStock??product.stock,
      expectedUpdatedAt:existing?.expectedUpdatedAt??product.updatedAt,stock,kind:"stocktake",reason:"stocktake"});
    persist(makeDraft(lines));
  }
  function forgetCount(productId:string) {
    const prior=draftRef.current;
    if(!prior||prior.pending||!canWrite)return;
    persist(makeDraft(prior.lines.filter(line=>line.productId!==productId)));
  }
  async function discard() {
    const prior=draftRef.current;
    if(!prior||prior.pending||running.current||!valid())return;
    if(!await confirmAction("在庫の下書きだけを削除します。登録済みの在庫は変更しません。",{confirmLabel:"下書きを破棄"}))return;
    if(!valid()||draftRef.current!==prior)return;
    persist(undefined);
    setQuantity("");setSelected(undefined);setReview(false);
  }
  const chooseScanned=useCallback((product:Product)=>{
    if(!liveCurrent.current()||product.deleted||product.stock===null){notify("在庫を管理している商品を選んでください");return false;}
    if(mode==="stocktake"){setQuery(product.id);setHighlight(product.id);}
    else{setSelected(product.id);setQuantity("");}
    return true;
  },[mode]);
  useEffect(()=>{
    if(!highlight)return;
    // Exact scan result, not a fuzzy candidate. Focus only a mounted row.
    const timer=window.setTimeout(()=>document.getElementById("inventory-count-"+highlight)?.focus(),0);
    return()=>window.clearTimeout(timer);
  },[highlight,query]);
  async function switchMode(next:Mode) {
    if(next===mode||running.current||!valid())return;
    if(next==="history"){
      try{
        await prepareNavigation("inventory-history",()=>inventoryHistory({limit:historyLimit}),value=>{
          setHistory(value);setHistoryFilter(undefined);setHistoryCursors([]);setHistoryIndex(0);
          setMode(next);setReview(false);setSelected(undefined);setQuantity("");setQuery("");scrollToPageTop();
        },valid,false);
      }catch(error){fail(error);}
      return;
    }
    setMode(next);setReview(false);setSelected(undefined);setQuantity("");setQuery("");scrollToPageTop();
  }
  async function changeHistory(filter?:{id:string;name:string},cursor?:Cursor,go:"reset"|"next"|"previous"="reset") {
    if(running.current||!canWrite||!valid())return;
    running.current=true;wait(true);
    const stop=startLoading("在庫履歴を読み込み中…");
    try{
      const page=await inventoryHistory({productId:filter?.id,cursor,limit:historyLimit});
      if(!valid())return;
      flushSync(()=>{
        setHistoryFilter(filter);setHistory(page);
        if(go==="reset"){setHistoryCursors([]);setHistoryIndex(0);}
        else if(go==="next"){setHistoryCursors(old=>[...old.slice(0,historyIndex),cursor]);setHistoryIndex(i=>i+1);}
        else setHistoryIndex(i=>i-1);
      });
      scrollToPageTop();
    }catch(error){if(valid())fail(error);}
    finally{stop();running.current=false;if(alive.current)wait(false);}
  }
  async function beginReview() {
    if(!canWrite||!valid()||!draftRef.current?.lines.length||running.current||!saved||saveFailure||staleLines.length)return;
    await detailTransition("forward",()=>{if(!valid())return false;reviewBack.capture();setReview(true);});
  }
  async function prepareAdjustment() {
    if(!canWrite||!valid()||running.current||draftRef.current||!currentSelected||currentSelected.stock===null)return;
    const units=parseCount(quantity);
    const before=currentSelected.stock;
    const inc=reason==="receipt"||(reason==="other"&&increase);
    const after=units===undefined?undefined:before+(inc?units:-units);
    if(units===undefined||units<=0||after===undefined||after<0||after>maxStock){notify("変更する数量と在庫数を確認してください");return;}
    const next=makeDraft([{
      productId:currentSelected.id,expectedStock:before,expectedUpdatedAt:currentSelected.updatedAt,stock:after,
      kind:reason==="receipt"?"receipt":"adjustment",reason,
    }])!;
    // Persist before showing the review, and do not reuse a new operation ID
    // when the backend outcome later becomes unknown.
    running.current=true;wait(true);
    const stop=startLoading("入荷・調整内容を保存中…");
    try{
      await saveInventoryDraft(next);
      if(!valid())return;
      acceptDraft(next);setQuantity("");setSaved(true);setSaveFailure(false);
      await detailTransition("forward",()=>{if(!valid())return false;reviewBack.capture();setReview(true);},{immediate:true});
    }catch(error){if(valid())fail(error);}
    finally{stop();running.current=false;if(alive.current)wait(false);}
  }
  async function commit() {
    const entry=draftRef.current;
    if(!entry||!entry.lines.length||running.current||!canWrite||!valid()||(!entry.pending&&staleLines.length))return;
    running.current=true;wait(true);
    const stop=startLoading(entry.pending?"在庫の保存結果を確認中…":"在庫を更新中…");
    try{
      // Core binds the exact operation ID and captures a pending journal
      // before network dispatch. Retrying can only reconcile this same batch.
      await saving.current;
      if(!valid()||draftRef.current!==entry)return;
      await adjustInventory(entry.lines,entry.operationId);
      settledOperations.current.add(entry.operationId);
      if(!valid())return;
      // Keep the just-confirmed quantities available until the parent
      // catalogue LiveQuery sees the same revision, rather than flashing an
      // empty draft beside the previous registered quantities.
      const confirmed=await db.products.bulkGet(entry.lines.map(line=>line.productId)).catch(()=>[]);
      if(!valid())return;
      const complete=()=>{
        if(!valid())return false as const;
        setConfirmedRows(old=>new Map([...old,...confirmed.flatMap(p=>p?[[p.id,p] as const]:[])]));
        acceptDraft(undefined);setReview(false);setSaved(true);setSaveFailure(false);setQuantity("");setSelected(undefined);
        notify("在庫を更新しました");
      };
      if(review)await detailTransition("back",complete,{immediate:true});
      else flushSync(complete);
    }catch(error){
      if(!valid())return;
      // Neither a lost response nor a scope change is proof of failure.
      const latest=await loadInventoryDraft().catch(()=>undefined);
      if(!valid())return;
      if(latest)acceptDraft(latest);
      else if(error instanceof InventoryAdjustmentUncertain)acceptDraft({...entry,pending:true});
      else acceptDraft(entry);
      if(!(error instanceof InventoryAdjustmentUncertain)&&!latest?.pending)
        settledOperations.current.add(entry.operationId);
      if(review)await detailTransition("back",()=>{if(!valid())return false;setReview(false);},{immediate:true});
      if(error instanceof InventoryAdjustmentUncertain||latest?.pending)notify("在庫の保存結果が未確定です。同じ内容で結果を確認してください。");
      else if(error instanceof Error&&["在庫が更新されています。再読み込みして確認してください","商品が更新されました。在庫を確認し直してください"].includes(error.message))
        notify("登録在庫が変更されました。数え直してください。");
      else fail(error);
    }finally{stop();running.current=false;if(alive.current)wait(false);}
  }
  const adjustmentBlocked=mode==="adjustment"&&draft&&!isAdjustment(draft)&&!pending;
  const stocktakeBlocked=mode==="stocktake"&&draft&&isAdjustment(draft)&&!pending;
  const lines=draft?.lines??[];
  const inventoryReason=busy?undefined:saveFailure?"下書きを保存し直してください。":!saved?"下書きを保存中です。":staleLines.length?"在庫が更新されました。数え直してください。":review||mode==="stocktake"||draft?!lines.length?"1商品以上の実際の数を入力してください。":undefined:!currentSelected?"商品を選んでください。":!parseCount(quantity)?"変更する数量を1点以上の整数で入力してください。":undefined;
  const deltaCount=lines.filter(line=>line.stock!==line.expectedStock).length;
  const uncounted=Math.max(0,tracked.length-lines.length);
  const blocked=!canWrite;
  return <div className="inventory-screen" data-back-retained-front>
    <div {...reviewBack.props} className="inventory-screen">
    <section className="inventory-card">
      <BackHeading title="在庫管理" disabled={busy} protect={protect}
        onBack={onBack}/>
      {blocked ? <p role="alert">現在は在庫管理を利用できません。店舗・通信状況・権限を確認して開き直してください。</p> :
      <>
      {<div className="inventory-tabs" role="group" aria-label="在庫管理の操作">
        {tabs.map(tab=><Button key={tab.id} type="button" variant="ghost" aria-pressed={mode===tab.id}
          disabled={busy} onClick={()=>protect(()=>void switchMode(tab.id))}>{tab.label}</Button>)}
      </div>}
      {!review&&pending&&<div className="inventory-warning" role="status"><strong>在庫の保存結果が未確定です</strong><p>新しく在庫を変更せず、同じ操作の結果を確認してください。</p>
        <Button disabled={busy} onClick={()=>void commit()}>在庫の保存結果を確認</Button></div>}
      {!review&&saveFailure&&!pending&&<div className="inventory-warning" role="alert"><strong>下書きを保存できませんでした</strong><p>入力はこの画面に残っています。</p><Button variant="outline" disabled={busy} onClick={()=>persist(draftRef.current)}>下書きを保存し直す</Button></div>}
      {mode==="stocktake"&&!pending&&<>
        {stocktakeBlocked?<div className="inventory-note-panel"><strong>入荷・調整の下書きがあります</strong><p>確認するか、不要な下書きを破棄してください。</p><Button variant="outline" onClick={()=>void switchMode("adjustment")}>入荷・調整を開く</Button></div>:<>
        <p>実際に数えた在庫を入力します。</p>
        {tracked.length>maxBatch&&<small>一度に500商品まで確認できます。</small>}
        <div className="inventory-count-progress"><strong>確認済み {number(lines.length)} / {number(tracked.length)} 商品</strong>
          <span>{!saved?"保存中…":lines.length?"下書き":"未入力"}</span></div>
        {staleLines.length>0&&<div className="inventory-warning" role="alert"><strong>{staleLines.length}件の登録在庫が変更されました</strong><p>変更された商品だけ数え直してください。確定するまで登録在庫は変更しません。</p>
          {staleLines.map(line=><Button key={line.productId} type="button" variant="outline" onClick={()=>forgetCount(line.productId)} disabled={busy}>{byId.get(line.productId)?.name??"削除・管理対象外の商品"}の確認を解除</Button>)}</div>}
        <InventorySearch products={tracked} query={query} setQuery={value=>{setQuery(value);setHighlight(undefined);}}
          extra={<Scanner onSelectProduct={chooseScanned} disabled={busy} />} disabled={busy}>
          {(matches,finish)=><>
            <div className="inventory-row-heading" aria-hidden="true"><span>商品</span><span>登録数</span><span>実際の数</span><span>差</span></div>
            <Paginated key={query} items={matches} label="棚卸しする商品" render={page=>page.map(p=>{
              const line=lineMap.get(p.id),outdated=Boolean(line&&changed(p,line));
              return <div className="inventory-count-row" key={p.id} data-stale={outdated||undefined}>
                <ProductTitle product={p}/>
                <span>{number(p.stock)}</span>
                {outdated?<Button variant="outline" className="inventory-recount" onClick={()=>forgetCount(p.id)} type="button">数え直す</Button>:
                  <input id={"inventory-count-"+p.id} aria-label={p.name+"の実際の数"} inputMode="numeric" pattern="[0-9０-９]{1,8}"
                    value={line?String(line.stock):""} placeholder="—" disabled={busy}
                    onFocus={finish} onChange={e=>count(p,e.target.value)}/>}
                <Delta value={line&&!outdated?difference(line.expectedStock,line.stock):null}/>
              </div>;
            })}/>
          </>}
        </InventorySearch>
        <p className="inventory-note"><Info size={16} aria-hidden="true"/>確定するまで登録在庫は変わりません。空欄の商品は未確認です。</p>
        {!!lines.length&&<Button type="button" variant="ghost" className="inventory-discard" onClick={()=>void discard()} disabled={busy}>下書きを破棄</Button>}
        </>}
      </>}
      {mode==="adjustment"&&!pending&&<>
        {adjustmentBlocked?<div className="inventory-note-panel"><strong>棚卸しの下書きがあります</strong><p>棚卸しを確定するか下書きを破棄してから入荷・調整を行ってください。</p><Button type="button" variant="outline" onClick={()=>void switchMode("stocktake")}>棚卸しを開く</Button></div>
          :draft&&isAdjustment(draft)?<div className="inventory-note-panel"><strong>入荷・調整の下書き</strong><ProductTitle product={byId.get(lines[0]?.productId??"")}/>
            <p>{number(lines[0]?.expectedStock)} → {number(lines[0]?.stock)}（{reasonLabels[lines[0]?.reason??""]??"調整"}）</p>
            {!!staleLines.length&&<p role="alert" className="danger">在庫が変更されました。下書きを破棄して、現在の在庫を確認してください。</p>}
            <Button type="button" variant="outline" disabled={busy} onClick={()=>void discard()}>下書きを破棄</Button></div>
          :<>
            <p>入荷、破損などで変わった在庫数と理由を記録します。</p>
            {currentSelected?<div className="inventory-adjustment-form stack">
              <div className="inventory-selected"><ProductTitle product={currentSelected}/><Button type="button" variant="outline" onClick={()=>protect(()=>{setSelected(undefined);setQuantity("");})}>変更</Button></div>
              <div className="inventory-note-panel">現在の在庫：<strong>{number(currentSelected.stock)} 点</strong></div>
              <label>理由<select aria-label="在庫変更の理由" value={reason} onChange={e=>setReason(e.target.value as typeof reason)}>
                <option value="receipt">入荷</option><option value="damage">破損</option><option value="lost">紛失</option><option value="other">その他の修正</option>
              </select></label>
              {reason==="other"&&<div className="inventory-tabs" role="group" aria-label="在庫数の増減">
                <Button variant="ghost" aria-pressed={increase} onClick={()=>setIncrease(true)}>増やす</Button><Button variant="ghost" aria-pressed={!increase} onClick={()=>setIncrease(false)}>減らす</Button>
              </div>}
              <label>{reason==="receipt"||reason==="other"&&increase?"増やす数":"減らす数"}（点） <RequiredMark/>
                <ClearableInput aria-required="true" aria-label="変更する数量" inputMode="numeric" pattern="[0-9０-９]{1,8}" value={quantity}
                  onValueChange={setQuantity} placeholder="例：3"/>
              </label>
              {parseCount(quantity)!==undefined&&<small>変更後の在庫：{number((currentSelected.stock??0)+(reason==="receipt"||reason==="other"&&increase?1:-1)*parseCount(quantity)!)} 点</small>}
            </div>:<InventorySearch products={tracked} query={query} setQuery={setQuery}
              extra={<Scanner onSelectProduct={chooseScanned} disabled={busy}/>}>
              {(matches,finish)=><Paginated key={query} items={matches} label="入荷・調整する商品" render={page=>page.map(p=><Button type="button" variant="outline" className="inventory-picker-row" key={p.id}
                onClick={()=>{finish();setSelected(p.id);setQuantity("");}}><ProductTitle product={p}/><span>在庫 {number(p.stock)}</span></Button>)}/>}
            </InventorySearch>}
          </>}
      </>}
      {mode==="history"&&<>
        <p>在庫数が変わった記録を新しい順に表示します。</p>
        <small>機能追加前の履歴は表示されません。</small>
        {historyFilter&&<div className="inventory-selected"><strong>{historyFilter.name}の履歴</strong><Button type="button" variant="outline" disabled={busy} onClick={()=>void changeHistory()}>すべて</Button></div>}
        <Button type="button" variant="outline" disabled={busy} onClick={()=>void changeHistory(historyFilter)}>
          <RotateCcw size={17} aria-hidden="true"/> 更新
        </Button>
        {history&&history.movements.length===0&&<p role="status">在庫の変更履歴はまだありません。</p>}
        {history?.movements.map(move=><HistoryRow key={move.id} move={move} filter={!historyFilter?()=>void changeHistory({id:move.productId,name:move.productName}):undefined} disabled={busy}/>)}
        {history&&(historyIndex>0||history.nextCursor)&&<div className="inventory-pagination" role="group" aria-label="在庫履歴のページ切り替え">
          <Button type="button" variant="outline" disabled={busy||historyIndex===0} onClick={()=>void changeHistory(historyFilter,historyIndex>1?historyCursors[historyIndex-2]:undefined,"previous")}>前へ</Button>
          <small>{historyIndex+1} ページ</small>
          <Button type="button" variant="outline" disabled={busy||!history.nextCursor} onClick={()=>void changeHistory(historyFilter,history.nextCursor,"next")}>次へ</Button>
        </div>}
      </>}
      </>}
    </section>
    {!blocked&&!pending&&mode!=="history"&&(
      !stocktakeBlocked&&!adjustmentBlocked&&(mode==="stocktake"||draft&&isAdjustment(draft)||currentSelected)&&<div className="inventory-primary-action">
        <ActionReason id="inventory-action-reason-entry" reason={inventoryReason}/><Button aria-describedby={inventoryReason?"inventory-action-reason-entry":undefined} type="button" disabled={busy||!saved||saveFailure||Boolean(staleLines.length)||
          (mode==="stocktake"||draft?lines.length===0:!currentSelected||!parseCount(quantity))}
          onClick={()=>void (mode==="adjustment"&&!draft?prepareAdjustment():beginReview())}>内容を確認する</Button>
      </div>
    )}
    </div>
    {review&&<div data-back-retained-front className="inventory-screen">
      <section className="inventory-card">
        <BackHeading title="在庫変更の確認" disabled={busy} protect={protect} onBack={()=>setReview(false)}/>
        {blocked?<p role="alert">店舗・通信状況・権限を確認して開き直してください。</p>:<>
        {pending&&<div className="inventory-warning" role="status"><strong>在庫の保存結果が未確定です</strong><p>新しく在庫を変更せず、同じ操作の結果を確認してください。</p><Button disabled={busy} onClick={()=>void commit()}>在庫の保存結果を確認</Button></div>}
      {!pending&&<>
        <div className="inventory-review-summary">
          <strong>{isAdjustment(draft)?"入荷・調整の内容":`確認済み ${number(lines.length)} / ${number(tracked.length)} 商品`}</strong>
          <span>変更 {number(deltaCount)}件{!isAdjustment(draft)&&` ・ 未確認 ${number(uncounted)}件は変更しません`}</span>
        </div>
        {staleLines.length>0&&<p className="inventory-warning" role="alert">他の操作により在庫が変わりました。戻って、商品を数え直してください。</p>}
        <div className="inventory-row-heading" aria-hidden="true"><span>商品</span><span>登録数</span><span>変更後</span><span>差</span></div>
        <Paginated items={lines} label="確認済み商品" render={page=>page.map(line=><div className="inventory-count-row" key={line.productId}>
          <ProductTitle product={byId.get(line.productId)}/><span>{number(line.expectedStock)}</span><strong>{number(line.stock)}</strong><Delta value={difference(line.expectedStock,line.stock)}/>
        </div>)}/>
        <p className="inventory-note"><Info size={16} aria-hidden="true"/>内容を確認して確定してください。</p>
      </>}
        </>}
      </section>
      {!blocked&&!pending&&mode!=="history"&&<div className="inventory-primary-action"><ActionReason id="inventory-action-reason-review" reason={inventoryReason}/><Button aria-describedby={inventoryReason?"inventory-action-reason-review":undefined} disabled={busy||!lines.length||!saved||Boolean(staleLines.length)} onClick={()=>void commit()}>在庫を確定する</Button></div>}
    </div>}
  </div>;
}
function HistoryRow({move,filter,disabled}:{move:InventoryMovement;filter?:()=>void;disabled:boolean}){
  return <article className="inventory-history-row">
    <div className="inventory-history-title"><strong>{move.productName}</strong><small>{kindLabels[move.kind]??"在庫変更"}</small></div>
    <small>{new Date(move.createdAt).toLocaleString("ja-JP")}{move.productNumber!==undefined?" ・ No."+formatProductNumber(move.productNumber):""}</small>
    <div className="inventory-history-stock"><span>変更前 {number(move.before)}</span><span aria-hidden="true">→</span><span>変更後 {number(move.after)}</span><Delta value={move.delta}/></div>
    <small>{move.actor ? "担当 "+move.actor+" ・ " : ""}{move.reason?reasonLabels[move.reason]??move.reason:kindLabels[move.kind]??"在庫変更"}</small>
    {filter&&<Button type="button" variant="ghost" onClick={filter} disabled={disabled}>この商品の履歴を見る</Button>}
  </article>;
}
