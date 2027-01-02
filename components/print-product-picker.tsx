import {backDirection,canStartBackGesture,completedBackGesture} from "../lib/back-gesture";
import { useEffect, useId, useMemo, useRef, useState, type RefObject, type PointerEvent } from "react";
import { ChevronLeft, Package, Minus, Plus, Search } from "lucide-react";
import type { Product } from "../lib/db";
import { productPrice } from "../lib/store";
import { Button } from "./button";
import { Paginated } from "./paginated";
import { ClearableInput } from "./clearable-input";
import { formatProductNumber } from "../lib/product-number";
import { sortProducts, productSortOptions, type ProductSort } from "../lib/product-sort";
import { createProductSearch } from "../lib/product-search";
import {readingAliases,useProductReadings,readingSearchStatus,readingResultCount,ReadingSearchFeedback} from "./product-reading-context";
import {SearchFocusHeader,SearchFilterSheet,SearchFilterButton,useSearchFocus} from "./search-focus";
import {RelatedProductResults,useProductSemanticSearch} from "./product-semantic-search";
import {useProductSearchQuery} from "./product-search-query";
import { copyCount } from "../lib/print";
import "./print-product-picker.css";

import { printRegistrationRange, type DateFilter, PRINT_DAY, PRINT_JST } from "../lib/print-filter";

export function PrintProductPicker({
  dialog,
  products,
  counts,
  update,
  catalog,
  onDecide,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  products: Product[];
  counts: Record<string, number>;
  update: (
    change: (previous: Record<string, number>) => Record<string, number>,
  ) => void;
  catalog: boolean;
  onDecide?:()=>void;
}) {
  const title = useId();
  const gesture = useRef<{ id: number; x: number; y: number; time: number; target: Element } | null>(null);
  function close() {
    gesture.current = null;
    dialog.current?.close();
  }
  function onPointerDown(event: PointerEvent<HTMLDialogElement>) {
    if (event.pointerType !== "touch") return;
    gesture.current = null;
    // Touch browsers can retarget a nearby label/checkbox via fat-finger
    // adjustment even when the actual finger started in the empty padding.
    // The physical start location, not that adjusted activation target, must
    // distinguish the edge from an actual input or control.
    const target=event.currentTarget;
    if(!event.isPrimary||!(event.target instanceof Element)||!canStartBackGesture(target,event.target,event.clientX,event.clientY,{edgeOnly:true,physicalTarget:true}))return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, target };
    // Capture only an accepted touch, not controls or vertical scrolling. The
    // pan-y touch action still allows the browser to cancel for vertical scroll.
    try { target.setPointerCapture(event.pointerId); } catch { /* native bubbling remains usable */ }
  }
  function onPointerMove(event: PointerEvent<HTMLDialogElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (backDirection(dx,dy)==="reject") {
      gesture.current = null;
      if (start.target.hasPointerCapture(event.pointerId))
        start.target.releasePointerCapture(event.pointerId);
    }
  }
  function onPointerUp(event: PointerEvent<HTMLDialogElement>) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || event.pointerId !== start.id || window.getSelection()?.toString()) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (completedBackGesture(dx,dy,event.timeStamp-start.time,event.currentTarget.clientWidth)){
      if(searchActive)finishSearch();else close();
    }
  }
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const {effectiveQuery:deferredQuery,pending:queryPending,compositionEvents}=useProductSearchQuery(query);
  const {active:searchActive,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus(true,dialog);
  const readings=useProductReadings();
  const readingStatus=readingSearchStatus(readings,deferredQuery);
  const searchIncomplete=queryPending||readingStatus!=="ready";
  function changeQuery(value:string){setQuery(value);}
  const [category, setCategory] = useState("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [sort, setSort] = useState<ProductSort|"relevance">("relevance");
  const [filterDraft,setFilterDraft]=useState<{category:string;date:DateFilter;sort:ProductSort|"relevance";selected:boolean}>();
  const [bulkCount, setBulkCount] = useState("1");
  const bulkDialog = useRef<HTMLDialogElement>(null);
  const bulkTitle = useId();
  // Calendar filters follow JST midnight and a resumed background page;
  // keep render pure and never reuse yesterday's date window on return.
  const [nowDay,setNowDay]=useState(()=>Math.floor((Date.now()+PRINT_JST)/PRINT_DAY));
  useEffect(()=>{
    let timer:number;
    const schedule=()=>{
      window.clearTimeout(timer);
      const now=Date.now(), day=Math.floor((now+PRINT_JST)/PRINT_DAY);
      timer=window.setTimeout(refresh,Math.max(1,(day+1)*PRINT_DAY-PRINT_JST-now+20));
    };
    const refresh=()=>{setNowDay(Math.floor((Date.now()+PRINT_JST)/PRINT_DAY));schedule()};
    const visibility=()=>{if(!document.hidden)refresh()};
    schedule();
    window.addEventListener("focus",refresh);
    window.addEventListener("pageshow",refresh);
    document.addEventListener("visibilitychange",visibility);
    return()=>{window.clearTimeout(timer);window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",visibility)};
  },[]);
  const categories = useMemo(() => [...new Set(products.map(p => p.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ja")), [products]);
  // Index only the already authorized current-store catalogue. Filters and
  // copy quantities never rebuild the search index; replacing the catalogue
  // creates a fresh index and no IndexedDB/model/network requests are needed.
  const productSearch=useMemo(()=>createProductSearch(products,readingAliases(readings.rows)),[products,readings.rows]);
  const groups=useMemo(()=>productSearch.searchGroups(deferredQuery),[productSearch,deferredQuery]);
  const filterKey = JSON.stringify([deferredQuery, category, dateFilter, sort, selectedOnly, nowDay]);
  const filtered = useMemo(() => {
    const [from, until] = printRegistrationRange(nowDay * PRINT_DAY - PRINT_JST, dateFilter);
    const matches=(p:Product)=>(category === "all" || category === "category:" + p.category) &&
      p.createdAt >= from && p.createdAt < until;
    if(!deferredQuery.normalize("NFKC").trim())return sortProducts(products.filter(matches),sort==="relevance"?"updated-new":sort);
    // Explicit sorts operate within match tiers so an approximate candidate
    // never precedes an exact/partial match. Empty search keeps the former
    // update-date ordering (or the user's chosen explicit sort).
    return groups.flatMap(group=>{
      const rows=group.filter(matches);
      return sort==="relevance"?rows:sortProducts(rows,sort);
    });
  }, [products, groups, deferredQuery, category, dateFilter, sort, nowDay]);
  const visible = useMemo(() => selectedOnly
    ? filtered.filter(p => copyCount(counts[p.id]) > 0) : filtered, [filtered, selectedOnly, counts]);
  const ordinary=useMemo(()=>groups.flat(),[groups]);
  const related=useProductSemanticSearch(products,queryPending?"":deferredQuery,ordinary,true);
  const relatedVisible=related.filter(p=>{
    const [from,until]=printRegistrationRange(nowDay*PRINT_DAY-PRINT_JST,dateFilter);
    return (category==="all"||category==="category:"+p.category)&&p.createdAt>=from&&p.createdAt<until&&(!selectedOnly||copyCount(counts[p.id])>0);
  });
  const { selectedCount, selectedLength } = useMemo(() => {
    let selectedCount = 0, selectedLength = 0;
    for (const p of products) {
      const count = copyCount(counts[p.id]);
      if (count) selectedCount++;
      selectedLength += count;
    }
    return { selectedCount, selectedLength };
  }, [products, counts]);
  const draftCount=useMemo(()=>{
    if(!filterDraft)return 0;
    const [from,until]=printRegistrationRange(nowDay*PRINT_DAY-PRINT_JST,filterDraft.date);
    return groups.flat().reduce((sum,p)=>sum+Number((filterDraft.category==="all"||filterDraft.category==="category:"+p.category)
      &&(p.createdAt>=from&&p.createdAt<until)&&(!filterDraft.selected||copyCount(counts[p.id])>0)),0);
  },[filterDraft,groups,counts,nowDay]);
  const hasUnselected = visible.some(p => copyCount(counts[p.id]) === 0);
  const hasSelected = visible.some(p => copyCount(counts[p.id]) > 0);
  const setCount = (id: string, value: number) => {
    if(!queryPending)update(previous => ({ ...previous, [id]: copyCount(value) }));
  };
  const changeCount = (id: string, delta: number) => {
    if(!queryPending)update(previous => ({ ...previous, [id]: copyCount(copyCount(previous[id]) + delta) }));
  };
  function bulkSelect(select: boolean) {
    if(queryPending||readingStatus==="pending")return;
    // One update for all matching rows including pages outside the viewport.
    // Selections under other filters remain untouched.
    update(previous => {
      const next = { ...previous };
      for (const p of visible) next[p.id] = select ? copyCount(previous[p.id]) || 1 : 0;
      return next;
    });
  }
  function applyCopies() {
    if (catalog || !selectedCount || !/^\d+$/.test(bulkCount) || +bulkCount < 1 || +bulkCount > 500) return;
    update(previous => {
      const next = { ...previous };
      for (const p of products) if (copyCount(previous[p.id]) > 0) next[p.id] = +bulkCount;
      return next;
    });
    bulkDialog.current?.close();
  }

  return (
    <dialog
      ref={dialog}
      className="print-product-picker search-focus-surface"
      data-search-focus={searchAttribute}
      aria-labelledby={title}
      onPointerDownCapture={onPointerDown}
      onPointerMoveCapture={onPointerMove}
      onPointerUpCapture={onPointerUp}
      onPointerCancel={() => { gesture.current = null; }}
      onLostPointerCapture={(event) => {
        if (event.target === gesture.current?.target && event.pointerId === gesture.current.id) gesture.current = null;
      }}
      onClose={() => { gesture.current = null; compositionEvents.onBlur();finishSearch(); }}
    >
      <div className="print-picker-controls print-picker-compact search-focus-controls" tabIndex={-1}
        ref={container => container?.setAttribute("autofocus", "")}>
        <SearchFocusHeader title="印刷する商品を検索" finish={finishSearch}/>
        <div className="print-picker-heading search-focus-hide">
          <Button type="button" size="icon" variant="ghost" aria-label="戻る" onClick={close}><ChevronLeft /></Button>
          <h2 id={title}>印刷する商品</h2>
        </div>
        <small className="print-picker-total search-focus-hide">全{products.length.toLocaleString("ja-JP")}商品</small>
        <div className="print-picker-search">
          <Search aria-hidden="true" size={18}/>
          <ClearableInput aria-label="商品検索" placeholder="商品名・メモ・番号・コードで検索"
            type="search" value={query} onValueChange={changeQuery} {...compositionEvents}
            onFocus={focusSearch} onBlur={()=>{compositionEvents.onBlur();blurSearch();}}/>
        </div>
        <div className="print-picker-date search-focus-hide" role="group" aria-label="登録日で絞り込む">
          {([["all","すべて"],["today","今日登録"],["week","直近7日"]] as const).map(([value,label]) =>
            <Button key={value} type="button" variant="outline" aria-pressed={dateFilter===value}
              onClick={()=>setDateFilter(value)}>{label}</Button>)}
        </div>
        <div className="print-picker-filters search-focus-hide">
          <select aria-label="カテゴリーで絞り込む" value={category} onChange={e=>setCategory(e.target.value)}>
            <option value="all">すべてのカテゴリー</option>
            <option value="category:">カテゴリーなし</option>
            {categories.map(name=><option key={name} value={"category:"+name}>{name}</option>)}
          </select>
          <select aria-label="印刷商品の並び順" value={sort} onChange={e=>setSort(e.target.value as ProductSort|"relevance")}>
            <option value="relevance">検索順</option>
            {productSortOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="print-picker-tabs search-focus-hide" role="group" aria-label="選択済み商品の絞り込み">
          <Button type="button" variant="ghost" aria-pressed={!selectedOnly} onClick={()=>setSelectedOnly(false)}>すべて</Button>
          <Button type="button" variant="ghost" aria-pressed={selectedOnly} onClick={()=>setSelectedOnly(true)}>選択済み（{selectedCount.toLocaleString("ja-JP")}）</Button>
        </div>
        {searchActive&&<div className="search-list-toolbar"><small aria-live="polite">{queryPending?"検索結果を更新中":readingResultCount(visible.length,readingStatus)}</small>
          <SearchFilterButton active={category!=="all"||dateFilter!=="all"||sort!=="relevance"||selectedOnly}
            onClick={()=>{finishSearch();setFilterDraft({category,date:dateFilter,sort,selected:selectedOnly});}}/></div>}
        <div className="print-picker-resultbar">
          <small className="search-focus-hide" aria-live="polite">{queryPending?"検索結果を更新中":readingStatus==="ready"?"絞り込み結果 "+visible.length.toLocaleString("ja-JP")+"件":readingResultCount(visible.length,readingStatus)}</small>
          <div className="print-picker-bulk-links">
            {hasUnselected && <Button type="button" variant="ghost" disabled={queryPending||readingStatus==="pending"} aria-label={"表示対象をすべて選択（"+visible.length.toLocaleString("ja-JP")+"件）"} onClick={()=>bulkSelect(true)}>{visible.length.toLocaleString("ja-JP")}件を一括選択</Button>}
            {hasSelected && <Button type="button" variant="ghost" disabled={queryPending||readingStatus==="pending"} aria-label={"表示対象をすべて解除（"+visible.length.toLocaleString("ja-JP")+"件）"} onClick={()=>bulkSelect(false)}>{visible.length.toLocaleString("ja-JP")}件を一括解除</Button>}
          </div>
        </div>
        {queryPending?<small role="status">検索中…</small>:<ReadingSearchFeedback status={readingStatus}/>}
      </div>
      <div className="print-picker-results search-focus-results" inert={queryPending} aria-busy={queryPending||undefined}>
        {!queryPending&&readingStatus==="ready"&&!visible.length&&<p>該当する商品はありません。</p>}
        <Paginated key={filterKey} items={visible} label="印刷する商品" render={page=>page.map(p=>{
          const copies=copyCount(counts[p.id]);
          return <div className="print-picker-row" key={p.id}>
            <label className="print-picker-product">
              <input type="checkbox" checked={copies>0} onChange={e=>setCount(p.id,+e.target.checked)}/>
              <span className="print-picker-product-icon"><Package aria-hidden="true" size={20}/></span>
              <span className="print-picker-product-info">
                {p.productNumber!==undefined&&<small>No.{formatProductNumber(p.productNumber)}</small>}
                <b>{p.name}</b>
                <small>{productPrice(p.price,p.taxRate)}</small>
              </span>
            </label>
            {!catalog&&<div className="print-picker-copy">
              <Button type="button" variant="ghost" disabled={copies===0} aria-label={p.name+"を1枚減らす"} onClick={()=>changeCount(p.id,-1)}><Minus size={16}/></Button>
              <input aria-label={p.name+"の枚数"} type="number" inputMode="numeric" min={0} max={500}
                value={copies||""} placeholder="0" onChange={e=>setCount(p.id,+e.target.value)}/>
              <Button type="button" variant="ghost" disabled={copies===500} aria-label={p.name+"を1枚増やす"} onClick={()=>changeCount(p.id,1)}><Plus size={16}/></Button>
            </div>}
          </div>;
        })}/>
        {!queryPending&&<RelatedProductResults rows={relatedVisible} choose={changeQuery}/>}
      </div>
      <footer className="print-picker-footer search-focus-hide">
        <div className="print-picker-summary">
          <strong aria-live="polite">{selectedCount}商品を選択中{!catalog&&"・"+selectedLength+"枚"}</strong>
          {!catalog&&<Button type="button" variant="outline" disabled={!selectedCount} onClick={()=>{setBulkCount("1");bulkDialog.current?.showModal()}}>一括枚数</Button>}
        </div>
        <Button type="button" onClick={()=>{close();requestAnimationFrame(()=>onDecide?.());}}>決定</Button>
      </footer>
      {filterDraft&&<SearchFilterSheet count={searchIncomplete?"条件を適用":draftCount.toLocaleString("ja-JP")+"件の商品を表示"}
        apply={()=>{setCategory(filterDraft.category);setDateFilter(filterDraft.date);setSort(filterDraft.sort);setSelectedOnly(filterDraft.selected);setFilterDraft(undefined);}}
        close={()=>setFilterDraft(undefined)} reset={()=>setFilterDraft({category:"all",date:"all",sort:"relevance",selected:false})}>
        <label>登録日で絞り込む<select aria-label="登録日で絞り込む" value={filterDraft.date} onChange={e=>setFilterDraft(d=>d&&({...d,date:e.target.value as DateFilter}))}>
          <option value="all">すべて</option><option value="today">今日登録</option><option value="week">直近7日</option>
        </select></label>
        <label>カテゴリー<select aria-label="カテゴリーで絞り込む" value={filterDraft.category} onChange={e=>setFilterDraft(d=>d&&({...d,category:e.target.value}))}>
          <option value="all">すべてのカテゴリー</option><option value="category:">カテゴリーなし</option>
          {categories.map(name=><option key={name} value={"category:"+name}>{name}</option>)}
        </select></label>
        <label>並び替え<select aria-label="印刷商品の並び順" value={filterDraft.sort} onChange={e=>setFilterDraft(d=>d&&({...d,sort:e.target.value as ProductSort|"relevance"}))}>
          <option value="relevance">検索順</option>{productSortOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>選択済み商品の絞り込み<select value={filterDraft.selected?"selected":"all"} onChange={e=>setFilterDraft(d=>d&&({...d,selected:e.target.value==="selected"}))}>
          <option value="all">すべて</option><option value="selected">選択済み</option>
        </select></label>
      </SearchFilterSheet>}
      {!catalog&&<dialog ref={bulkDialog} className="print-picker-bulk-dialog" aria-labelledby={bulkTitle}>
        <h2 id={bulkTitle}>一括枚数</h2>
        <p>現在選択している{selectedCount}商品すべての枚数を設定します（1〜500枚）。</p>
        <label>枚数<input type="number" inputMode="numeric" min={1} max={500} value={bulkCount} onChange={e=>setBulkCount(e.target.value)}/></label>
        <Button type="button" disabled={!selectedCount||!/^\d+$/.test(bulkCount)||+bulkCount<1||+bulkCount>500} onClick={applyCopies}>反映</Button>
        <Button type="button" variant="outline" onClick={()=>bulkDialog.current?.close()}>キャンセル</Button>
      </dialog>}
    </dialog>
  );
}
