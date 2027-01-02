"use client";
import {usePosMotionPresentation} from "../../components/pos-motion-presentation";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {flushSync} from "react-dom";
import { ArrowLeft, BookOpen, Package, Barcode, ScanLine, ChartColumn, Settings, ChevronRight, Search, X, Lightbulb } from "lucide-react";
import {ManualFigure} from "../../components/manual-figure";
import {FirstGuideDialog} from "../../components/first-guide";
import {SearchFocusHeader,useSearchFocus} from "../../components/search-focus";
import { ManualRuriSearch } from "../../components/manual-ruri-search";
import guide from "../../public/manual-content/ja.json";
import { createTextSearch, normalizeSearchText } from "../../lib/product-search";
import {useRetainedBackScreen} from "../../components/use-retained-back-screen";
import {useSurfaceBackSwipe} from "../../components/use-surface-back-swipe";
import { detailTransition } from "../../lib/detail-transition";
import { getPageScrollPosition, scrollToPagePosition } from "../../lib/scroll";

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
type Entry={id:string;depth:number;view:View;y:number};
type Rear={entry:Entry;prepared:boolean};
const initialEntry=(localAiOnly:boolean):Entry=>({id:"initial",depth:0,view:localAiOnly?{...home,ai:true}:home,y:0});
export function Manual({ localAiOnly=false, embedded=false, active=true, onExit }: { localAiOnly?: boolean; embedded?:boolean; active?:boolean; onExit?:()=>void }) {
  usePosMotionPresentation();
  const [current,setCurrent]=useState<Entry>(()=>initialEntry(localAiOnly));
  const [rear,setRear]=useState<Rear>();
  const currentRef=useRef(current),rearRef=useRef<Rear|undefined>(undefined);
  const visited=useRef(new Map<number,Entry>());
  const captureCurrent=useRef<(()=>void)|undefined>(undefined);
  const historyCapture=useRef<string|undefined>(undefined);
  const registerCapture=useCallback((capture:()=>void)=>{
    captureCurrent.current=capture;return()=>{if(captureCurrent.current===capture)captureCurrent.current=undefined;};
  },[]);
  const href=(v:View)=>guideHref(v,localAiOnly);
  const root=useRef<HTMLElement>(null);
  useSurfaceBackSwipe(active,()=>root.current);
  const getY=()=>embedded?(root.current?.parentElement?.scrollTop??0):getPageScrollPosition();
  const scrollY=(y:number)=>{if(embedded)root.current?.parentElement?.scrollTo(0,y);else scrollToPagePosition(y);};
  const key=()=>embedded?JSON.stringify([history.state?.guideView,history.state?.guideDepth??0,history.state?.guideEntry]):location.hash+"|"+String(history.state?.guideDepth??0)+"|"+String(history.state?.guideEntry);
  const pendingY=useRef<number|null>(null);
  const explicitBack=useRef(false);
  const lastHash=useRef<string|null>(null);
  function publish(next:Entry,previous?:Rear){
    currentRef.current=next;rearRef.current=previous;setCurrent(next);setRear(previous);
  }
  function remember(entry:Entry){
    visited.current.set(entry.depth,entry);
    if(visited.current.size>64)visited.current.delete(Math.min(...visited.current.keys()));
  }
  function change(v:View,replace=false){
    if(!active||lastHash.current!==key())return;
    const prior={...currentRef.current,y:getY()};
    if(!replace){
      captureCurrent.current?.();
      history.replaceState({...history.state,guideY:prior.y},"",location.href);
      remember(prior);
      for(const d of visited.current.keys())if(d>prior.depth)visited.current.delete(d);
    }
    const d=Number(history.state?.guideDepth||0)+(replace?0:1);
    const id=replace?prior.id:crypto.randomUUID();
    const state={...history.state,guideDepth:d,guideEntry:id,guideY:replace?prior.y:0,
      ...(embedded?{guideView:v}:{})};
    const url=embedded?location.href:href(v);
    if(replace)history.replaceState(state,"",url);else history.pushState(state,"",url);
    if(!replace)pendingY.current=0;
    lastHash.current=key();
    const next={id,depth:d,view:v,y:state.guideY};remember(next);
    publish(next,replace?rearRef.current:{entry:prior,prepared:false});
  }
  function navigate(v:View){
    void detailTransition("forward",()=>change(v),{scroll:false});
  }
  const valid=(entry:Entry)=>active&&(lastHash.current===key()||historyCapture.current===entry.id)&&(!embedded||history.state?.posManual===true)&&
    (currentRef.current.id===entry.id||rearRef.current?.entry.id===entry.id);
  useEffect(()=>{
    if(embedded&&!active){visited.current.clear();rearRef.current=undefined;queueMicrotask(()=>setRear(undefined));return;}
    lastHash.current=null;
    const load=(event?:Event)=>{
      if(embedded&&!history.state?.posManual)return;
      if(!history.state?.guideEntry)history.replaceState({...history.state,guideEntry:crypto.randomUUID()},"",location.href);
      const nextKey=key();if(lastHash.current===nextKey)return;
      const prior=currentRef.current;
      const nextDepth=Number(history.state?.guideDepth)||0;
      const stored=history.state?.guideView as View|undefined;
      const nextView=embedded?(stored&&typeof stored.q==="string"?stored:home):fromHash(localAiOnly);
      const next:Entry={id:String(history.state?.guideEntry),depth:nextDepth,view:nextView,y:Number(history.state?.guideY)||0};
      const movingBack=nextDepth<prior.depth,movingForward=nextDepth>prior.depth;
      let previous:Rear|undefined;
      if(movingForward&&nextDepth===prior.depth+1&&event){
        // Browser forward reaches a real screen through its existing entry.
        historyCapture.current=prior.id;
        try{captureCurrent.current?.();}finally{historyCapture.current=undefined;}
        const remembered={...prior,y:getY()};remember(remembered);
        previous={entry:remembered,prepared:false};
      }else if(movingBack){
        // Only one DOM is kept. A previously visited public static entry can
        // be prepared at its recorded geometry before a subsequent gesture.
        // An older AI query/result is never fabricated from missing state.
        const older=visited.current.get(nextDepth-1);
        if(older&&!older.view.ai)previous={entry:older,prepared:true};
      }
      lastHash.current=nextKey;remember(next);
      const show=()=>{pendingY.current=next.y;publish(next,previous);};
      if(explicitBack.current||(embedded&&event?.type==="popstate"&&movingBack)){
        explicitBack.current=false;void detailTransition("back",show,{scroll:false});
      }else if(embedded&&event?.type==="popstate"&&movingForward)void detailTransition("forward",show,{scroll:false});
      else show();
    };
    const reset=(event?:StorageEvent)=>{
      if(event?.key&&!["pos.remote","pos.session","neglegere-pos:registry"].includes(event.key)&&!event.key.startsWith("pos.shared")&&!event.key.startsWith("neglegere-pos:active"))return;
      visited.current.clear();rearRef.current=undefined;setRear(undefined);
    };
    explicitBack.current=false;load();
    window.addEventListener("popstate",load);window.addEventListener("hashchange",load);
    window.addEventListener("storage",reset);
    const pagehide=()=>reset();window.addEventListener("pagehide",pagehide);
    return()=>{window.removeEventListener("popstate",load);window.removeEventListener("hashchange",load);window.removeEventListener("storage",reset);window.removeEventListener("pagehide",pagehide);};
  // Location/history are browser state; handlers read the current entry refs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[localAiOnly,embedded,active]);
  useLayoutEffect(()=>{
    const y=pendingY.current;if(y!==null){pendingY.current=null;scrollY(y);}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[current]);
  function back(e:MouseEvent<HTMLAnchorElement>,fallback:View|null){
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
    if(Number(history.state?.guideDepth)>0){e.preventDefault();if(explicitBack.current)return;explicitBack.current=true;history.back();}
    else if(fallback){e.preventDefault();void detailTransition("back",()=>{change(fallback,true);pendingY.current=0;},{scroll:false});}
    else if(embedded){e.preventDefault();onExit?.();}
    else if(document.referrer&&new URL(document.referrer).origin===location.origin&&new URL(document.referrer).pathname==="/"){e.preventDefault();history.back();}
  }
  return <main ref={root} className="op-guide guide-retained-host" aria-label={localAiOnly?"オフラインAI":"操作マニュアル"}>
    {rear&&active&&rear.entry.id!==current.id&&<GuideScreen key={rear.entry.id} entry={rear.entry} visible={false} reconstruct={rear.prepared}
      localAiOnly={localAiOnly} allowed={()=>valid(rear.entry)} registerCapture={registerCapture} href={href} change={change} navigate={navigate} back={back}/>}
    <GuideScreen key={current.id} entry={current} visible={active} reconstruct={false} localAiOnly={localAiOnly}
      allowed={()=>valid(current)} registerCapture={registerCapture} href={href} change={change} navigate={navigate} back={back}/>
  </main>;
}

function GuideScreen({entry,visible,reconstruct,localAiOnly,allowed,registerCapture,href,change,navigate,back}:{
  entry:Entry;visible:boolean;reconstruct:boolean;localAiOnly:boolean;allowed:()=>boolean;registerCapture:(capture:()=>void)=>()=>void;
  href:(view:View)=>string;change:(view:View,replace?:boolean)=>void;navigate:(view:View)=>void;back:(e:MouseEvent<HTMLAnchorElement>,fallback:View|null)=>void;
}){
  const view=entry.view;
  const [measured,setMeasured]=useState(false);
  const preparing=!visible&&reconstruct&&!measured;
  const retained=useRetainedBackScreen<HTMLElement>(!visible&&!preparing,allowed,true);
  const capture=retained.capture;
  useLayoutEffect(()=>{if(visible)return registerCapture(capture);},[visible,capture,registerCapture]);
  useLayoutEffect(()=>{
    if(!preparing)return;
    const node=document.querySelector<HTMLElement>('.guide-screen-preparing[data-guide-screen="'+CSS.escape(entry.id)+'"]'),host=node?.parentElement;
    if(!node||node!==retained.props.ref.current||!host)return;
    const box=host.getBoundingClientRect();
    // The earlier view is rendered in layout, invisible and inert; measure
    // its real public content at the exact recorded historical scroll offset.
    node.style.left=box.left+"px";node.style.top=-entry.y+"px";node.style.width=box.width+"px";
    const restore=()=>{node.style.removeProperty("left");node.style.removeProperty("top");node.style.removeProperty("width");};
    let valid=true;
    // Capture and activate the retained witness in the same commit. A
    // transient visible=false/retained=false render must never clear capture.
    queueMicrotask(()=>{
      if(!valid||!node.isConnected)return;
      flushSync(()=>{capture();setMeasured(true);});
      restore();
    });
    return()=>{valid=false;restore();};
  // Measure this actual retained instance once, never every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[preparing,entry.id]);
  const [firstGuide,setFirstGuide]=useState(false);
  const composing=useRef(false);
  const [composition,setComposition]=useState<string>();
  const {attach,active:searchActive,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus(visible);
  const article=guide.articles.find(x=>x.id===view.article);
  const category=guide.categories.find(x=>x.id===view.category);
  const displayQuery=composition??view.q,effectiveQuery=useDeferredValue(displayQuery);
  const words=normalizeSearchText(effectiveQuery).split(/\s+/).filter(Boolean);
  const results=useMemo(()=>findArticles(normalizeSearchText(effectiveQuery).split(/\s+/).filter(Boolean),category?.id),[effectiveQuery,category?.id]);
  const searchPending=composition!==undefined||effectiveQuery!==displayQuery;
  const fallback:View|null=localAiOnly?(article?{...home,ai:true}:null):article?{category:article.category,q:""}:category||view.q||view.ai?home:null;
  function follow(e:MouseEvent<HTMLAnchorElement>,v:View){
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
    e.preventDefault();if(!visible||searchPending)return;finishSearch();navigate(v);
  }
  function row(id:string, summary=false) {
    const a=guide.articles.find(x=>x.id===id); if(!a)return null;
    const v={article:id,q:""};
    return <a className="guide-row" key={id} href={href(v)} onClick={e=>follow(e,v)}><span><strong>{a.title}</strong>{summary && <small>{a.purpose}</small>}</span><ChevronRight aria-hidden="true"/></a>;
  }
  return <section {...retained.props} inert={!visible} aria-hidden={!visible||undefined}
    className={"guide-screen"+(preparing?" guide-screen-preparing":"")}
    data-guide-screen={entry.id} data-back-retained-front={visible?"":undefined}>
    <div className="guide-toolbar"><a href={fallback?href(fallback):"/"} data-back="screen" aria-label="戻る" onClick={e=>{if(visible)back(e,fallback);}}><ArrowLeft size={21}/></a><h1>{localAiOnly ? "オフラインAI" : article ? "操作マニュアル" : category?.title ?? "操作マニュアル"}</h1></div>
    {article ? <article className="guide-paper">
      <p className="guide-eyebrow">{guide.categories.find(x=>x.id===article.category)?.title}　›　{article.section}</p><h2 className="guide-article-title">{article.title}</h2><p className="guide-lead">{article.purpose}</p>
      <h2>操作手順</h2><ol className="guide-steps">{article.steps.map((s,i)=><li key={i}><span aria-hidden="true">{i+1}</span><div>{s}{article.figure.step===i+1 && <ManualFigure articleId={article.id}/>}</div></li>)}</ol>

      <aside><Lightbulb size={18} aria-hidden="true"/><div><strong>操作のポイント</strong><p>{article.notice}</p></div></aside>
      <h2>関連する操作</h2><div className="guide-list">{article.related.map(id=>row(id))}</div>
    </article> : <div className="guide-paper search-focus-surface" ref={attach} data-search-focus={searchAttribute}>

      {localAiOnly || view.ai ? <ManualRuriSearch active={visible} onArticle={(e,id)=>follow(e,{article:id,q:""})} articleHref={(id)=>href({article:id,q:""})}/> : <>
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
    {visible&&!localAiOnly&&firstGuide&&<FirstGuideDialog onDismiss={()=>setFirstGuide(false)}/>}
  </section>;
}
