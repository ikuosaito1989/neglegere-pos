"use client";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ArrowLeft, BookOpen, Package, Barcode, ScanLine, ChartColumn, Settings, ChevronRight, Search, X, Lightbulb } from "lucide-react";
import {SkeletonImage} from "../../components/skeleton";
import {native} from "../../lib/platform";
import imageSizes from "./image-sizes.json";
import {FirstGuideDialog} from "../../components/first-guide";
import {SearchFocusHeader,useSearchFocus} from "../../components/search-focus";
import { ManualRuriSearch } from "../../components/manual-ruri-search";
import guide from "../../public/manual-content/ja.json";
import { createTextSearch, normalizeSearchText } from "../../lib/product-search";
import {useSurfaceBackSwipe} from "../../components/use-surface-back-swipe";
import {findBackControl} from "../../lib/back-gesture";
import { detailTransition } from "../../lib/detail-transition";
import { getPageScrollPosition, scrollToPagePosition } from "../../lib/scroll";

const manualImageSource=(src:string)=>native&&src.startsWith("/lp/")?src.replace("/lp/","/manual-shots/lp-"):src;
function ManualFigureImage({src,alt}:{src:string;alt:string}){
  const size=(imageSizes as Record<string,number[]>)[src];
  const [width,height]=size??[390,844];
  // CSS width:auto and height:auto have no box while a lazy image has no
  // intrinsic dimensions. Use the actual screenshot ratio and the existing
  // 24rem cap to reserve exactly the final responsive display rectangle.
  return <SkeletonImage src={manualImageSource(src)} alt={alt} loading="lazy" width={width} height={height}
    style={{width:`min(100%, ${width}px, ${24*width/height}rem)`,height:"auto",aspectRatio:`${width} / ${height}`}}/>;
}
const icons = { start: BookOpen, products: Package, print: Barcode, register: ScanLine, sales: ChartColumn, settings: Settings };
type View = { category?: string; article?: string; q: string; ai?: boolean };
const home: View = {q:""};
function fromHash(localAiOnly: boolean): View {
  const params = new URLSearchParams(location.hash.slice(1));
  return { article: params.get("article") || undefined, category: params.get("category") || undefined, q: params.get("q") ?? "", ai: localAiOnly || params.get("ai")==="1" };
}
function guideHref(v: View, localAiOnly: boolean) {
  const p = new URLSearchParams();
  if (v.article) p.set("article",v.article);
  if (v.category) p.set("category",v.category);
  if (v.q) p.set("q",v.q);
  if (v.ai && !localAiOnly) p.set("ai","1");
  return (localAiOnly ? "/local-ai" : "/manual") + (p.size ? "#" + p.toString() : "");
}
const aliases: Record<string,string> = { "商品コード":"jan ジャン バーコード", "返品":"返金", "商品画像":"写真 絵文字", "領収書":"レシート", "保留":"取り置き", "オフライン":"圏外 同期", "会計":"支払い お釣り", "バックアップ":"復元 機種変更" };
const searchable = guide.articles.map(a => {
  const text = [a.title,a.purpose,...a.steps,a.notice].join(" ");
  const extra = Object.entries(aliases).filter(([term])=>text.includes(term)).map(([,words])=>words);
  return {a, fields:[a.title,a.purpose,...a.steps,a.notice,...extra]};
});
// The previous keyword search required every whitespace-separated term and
// searched the full text including aliases. Preserve that AND contract and
// literal matches before approximate ones. This index is public guide data.
const keywordIndex = createTextSearch(searchable, row=>row.fields);
const titleIndex = createTextSearch(searchable, row=>[row.a.title]);
function findArticles(words:string[], category?:string) {
  if (!words.length) return searchable.filter(({a})=>!category||a.category===category).map(({a})=>a);
  const matches=words.map(word=>{
    const groups=keywordIndex.searchGroups(word);
    return new Map(groups.flatMap((group,rank)=>group.map(row=>[row,rank] as const)));
  });
  const titleMatches=words.map(word=>new Set(titleIndex.search(word)));
  return searchable.flatMap(row=>{
    if(category&&row.a.category!==category)return [];
    const ranks=matches.map(match=>match.get(row));
    if(ranks.some(rank=>rank===undefined))return [];
    const approximate=ranks.filter(rank=>rank===3).length;
    const matchedTitles=titleMatches.filter(matches=>matches.has(row)).length;
    return [{row,approximate,matchedTitles}];
  }).sort((a,b)=>a.approximate-b.approximate || (a.approximate ? b.matchedTitles-a.matchedTitles : 0)).map(({row})=>row.a);
}
export function Manual({ localAiOnly=false, embedded=false, active=true, onExit }: { localAiOnly?: boolean; embedded?:boolean; active?:boolean; onExit?:()=>void }) {
  const [view,setView] = useState<View>(localAiOnly ? {...home,ai:true} : home);
  const [firstGuide,setFirstGuide]=useState(false);
  useEffect(()=>{if(!active)queueMicrotask(()=>setFirstGuide(false));},[active]);
  const composing=useRef(false);
  const [composition,setComposition]=useState<string>();
  const {attach,active:searchActive,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus();
  const href=(v:View)=>guideHref(v,localAiOnly);
  const root=useRef<HTMLElement>(null);
  useSurfaceBackSwipe(active,()=>root.current,surface=>findBackControl(surface,'.guide-toolbar > a[aria-label="戻る"]'),true);
  const getY=()=>embedded?(root.current?.parentElement?.scrollTop??0):getPageScrollPosition();
  const scrollY=(y:number)=>{if(embedded)root.current?.parentElement?.scrollTo(0,y);else scrollToPagePosition(y);};
  const key=()=>embedded?JSON.stringify([history.state?.guideView,history.state?.guideDepth??0]):location.hash+"|"+String(history.state?.guideDepth??0);
  const pendingY = useRef<number|null>(null);
  const depth=useRef(0);
  const explicitBack=useRef(false);
  const lastHash=useRef<string|null>(null);
  const article = guide.articles.find(x=>x.id===view.article);
  const category = guide.categories.find(x=>x.id===view.category);
  const displayQuery=composition??view.q, effectiveQuery=useDeferredValue(displayQuery);
  const words = normalizeSearchText(effectiveQuery).split(/\s+/).filter(Boolean);
  const results = useMemo(()=>findArticles(normalizeSearchText(effectiveQuery).split(/\s+/).filter(Boolean),category?.id),[effectiveQuery,category?.id]);
  const searchPending=composition!==undefined||effectiveQuery!==displayQuery;
  function change(v: View, replace=false) {
    if (!replace) history.replaceState({...history.state, guideY:getY()},"",location.href);
    const state = {...history.state,guideDepth: Number(history.state?.guideDepth||0)+(replace?0:1),guideY:replace?getY():0,
      ...(embedded?{guideView:v}:{})};
    const url=embedded?location.href:href(v);
    if (replace) history.replaceState(state,"",url); else history.pushState(state,"",url);
    if (!replace) pendingY.current=0;
    lastHash.current=key();depth.current=state.guideDepth;
    setView(v);
  }
  function follow(e: MouseEvent<HTMLAnchorElement>, v: View) {
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0) return;
    e.preventDefault(); if(searchPending)return;finishSearch();void detailTransition("forward",()=>change(v),{scroll:false});
  }
  useEffect(()=>{
    if(embedded&&!active)return;
    lastHash.current=null;
    const load=(event?:Event)=>{
      if(embedded&&!history.state?.posManual)return;
      const nextKey=key();
      if(lastHash.current===nextKey)return;
      const previousDepth=depth.current;
      const nextDepth=Number(history.state?.guideDepth)||0;
      lastHash.current=nextKey;
      depth.current=nextDepth;
      const stored=history.state?.guideView as View|undefined;
      composing.current=false;setComposition(undefined);
      const next=embedded?(stored&&typeof stored.q==="string"?stored:home):fromHash(localAiOnly);
      const y=Number(history.state?.guideY)||0;
      const show=()=>{pendingY.current=y;setView({...next});};
      if(explicitBack.current||(embedded&&event?.type==="popstate"&&nextDepth<previousDepth)){
        explicitBack.current=false;void detailTransition("back",show,{scroll:false});
      } else if(embedded&&event?.type==="popstate"&&nextDepth>previousDepth)void detailTransition("forward",show,{scroll:false});
      else show();
    };
    explicitBack.current=false;
    load();
    window.addEventListener("popstate",load); window.addEventListener("hashchange",load);
    return ()=>{window.removeEventListener("popstate",load);window.removeEventListener("hashchange",load);};
  // Location/history are browser state; getY and key read the current mounted pane.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[localAiOnly,embedded,active]);
  useLayoutEffect(()=>{
    const y=pendingY.current;
    if (y!==null) {pendingY.current=null; scrollY(y);}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view]);
  const fallback: View | null = localAiOnly ? (article ? {...home,ai:true} : null) : article ? {category:article.category,q:""} : category||view.q||view.ai ? home : null;
  function back(e: MouseEvent<HTMLAnchorElement>){
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0) return;
    if(Number(history.state?.guideDepth)>0){e.preventDefault();if(explicitBack.current)return;explicitBack.current=true;history.back();}
    else if(fallback){e.preventDefault();void detailTransition("back",()=>{change(fallback,true);pendingY.current=0;},{scroll:false});}
    else if(embedded){e.preventDefault();onExit?.();}
    else if(document.referrer && new URL(document.referrer).origin===location.origin && new URL(document.referrer).pathname==="/"){e.preventDefault();history.back();}
  }
  function row(id:string, summary=false) {
    const a=guide.articles.find(x=>x.id===id); if(!a)return null;
    const v={article:id,q:""};
    return <a className="guide-row" key={id} href={href(v)} onClick={e=>follow(e,v)}><span><strong>{a.title}</strong>{summary && <small>{a.purpose}</small>}</span><ChevronRight aria-hidden="true"/></a>;
  }
  return <main ref={root} className="op-guide" aria-label={localAiOnly?"オフラインAI":"操作マニュアル"}>
    <div className="guide-toolbar"><a href={fallback?href(fallback):"/"} aria-label="戻る" onClick={back}><ArrowLeft size={21}/></a><h1>{localAiOnly ? "オフラインAI" : article ? "操作マニュアル" : category?.title ?? "操作マニュアル"}</h1></div>
    {article ? <article className="guide-paper">
      <p className="guide-eyebrow">{guide.categories.find(x=>x.id===article.category)?.title}　›　{article.section}</p><h2 className="guide-article-title">{article.title}</h2><p className="guide-lead">{article.purpose}</p>
      <h2>操作手順</h2><ol className="guide-steps">{article.steps.map((s,i)=><li key={i}><span aria-hidden="true">{i+1}</span><div>{s}{article.figure.step===i+1 && <figure><ManualFigureImage src={article.figure.src} alt={article.figure.alt}/><figcaption>画面例 · {article.figure.alt}</figcaption></figure>}</div></li>)}</ol>

      <aside><Lightbulb size={18} aria-hidden="true"/><div><strong>操作のポイント</strong><p>{article.notice}</p></div></aside>
      <h2>関連する操作</h2><div className="guide-list">{article.related.map(id=>row(id))}</div>
    </article> : <div className="guide-paper search-focus-surface" ref={attach} data-search-focus={searchAttribute}>

      {localAiOnly || view.ai ? <ManualRuriSearch onArticle={(e,id)=>follow(e,{article:id,q:""})} articleHref={(id)=>href({article:id,q:""})}/> : <>
      <SearchFocusHeader title="操作を検索" finish={finishSearch}/>
      <label className="guide-search"><Search size={19} aria-hidden="true"/><input type="search" aria-label="機能名・操作で検索" placeholder={category ? category.title+"に関する操作を検索" : "機能名・操作で検索"} value={displayQuery} onFocus={focusSearch} onBlur={blurSearch} onCompositionStart={e=>{composing.current=true;setComposition(e.currentTarget.value);}} onCompositionEnd={e=>{composing.current=false;setComposition(undefined);change({...view,q:e.currentTarget.value},true);}} onChange={e=>{const q=e.target.value;if(composing.current)setComposition(q);else change({...view,q},true);}}/>{(composition??view.q)&&<button type="button" aria-label="検索をクリア" onClick={()=>{composing.current=false;setComposition(undefined);change({...view,q:""},true);}}><X size={16}/></button>}</label>
      {searchActive&&<div className="search-list-toolbar"><small aria-live="polite">{results.length}件の記事</small></div>}
      <div className="search-focus-results" inert={searchPending} aria-busy={searchPending||undefined}>
      {category && !words.length ? [...new Set(results.map(a=>a.section))].map(section=><div key={section}><h2>{section}</h2><div className="guide-list">{results.filter(a=>a.section===section).map(a=>row(a.id))}</div></div>) : (words.length||searchActive) ? <><h2>検索結果 <small>{results.length}件</small></h2>
        {results.length ? <div className="guide-list">{results.map(a=>row(a.id,true))}</div> : <p role="status">該当する記事はありません。「在庫」「返品」など短い言葉で検索してください。</p>}</>
        : <><h2>はじめに</h2><a className="guide-start" href={href({category:"start",q:""})} onClick={e=>follow(e,{category:"start",q:""})}><BookOpen size={28} aria-hidden="true"/><span><strong>初めてスマホレジ「ぽす」を使う方</strong></span><ChevronRight aria-hidden="true"/></a>
        <button type="button" className="guide-start first-guide-manual-open" onClick={()=>setFirstGuide(true)}><BookOpen size={28} aria-hidden="true"/><span><strong>はじめてガイド</strong><small>5つのタブをイラストで確認</small></span><ChevronRight aria-hidden="true"/></button>
        <h2>機能別ガイド</h2><div className="guide-list">{guide.categories.filter(c=>c.id!=="start").map(c=>{
          const Icon=icons[c.id as keyof typeof icons];const v={category:c.id,q:""};
          return <a href={href(v)} onClick={e=>follow(e,v)} className="guide-row" key={c.id}><i><Icon size={22} aria-hidden="true"/></i><span><strong>{c.title}</strong><small>{c.summary}</small></span><ChevronRight aria-hidden="true"/></a>;})}</div></>}
      </div></>}
    </div>}
    {active&&!localAiOnly&&firstGuide&&<FirstGuideDialog onDismiss={()=>setFirstGuide(false)}/>}
  </main>;
}
