"use client";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowLeft, BookOpen, Package, Barcode, ScanLine, ChartColumn, Settings, ChevronRight, Search, X, Lightbulb } from "lucide-react";
import { ManualRuriSearch } from "../../components/manual-ruri-search";
import guide from "../../public/manual-content/ja.json";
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
function fold(s:string) {
  return s.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
}
const aliases: Record<string,string> = { "商品コード":"jan ジャン バーコード", "返品":"返金", "商品画像":"写真 絵文字", "領収書":"レシート", "保留":"取り置き", "オフライン":"圏外 同期", "会計":"支払い お釣り", "バックアップ":"復元 機種変更" };
const searchable = guide.articles.map(a => {
  const text = [a.title,a.purpose,...a.steps,a.notice].join(" ");
  const extra = Object.entries(aliases).filter(([term])=>text.includes(term)).map(([,words])=>words);
  return {a,index:fold(text+" "+extra.join(" "))};
});
export function Manual({ localAiOnly=false }: { localAiOnly?: boolean }) {
  const [view,setView] = useState<View>(localAiOnly ? {...home,ai:true} : home);
  const href=(v:View)=>guideHref(v,localAiOnly);
  const pendingY = useRef<number|null>(null);
  const explicitBack=useRef(false);
  const lastHash=useRef<string|null>(null);
  const article = guide.articles.find(x=>x.id===view.article);
  const category = guide.categories.find(x=>x.id===view.category);
  const words = fold(view.q).trim().split(/\s+/).filter(Boolean);
  const results = searchable.filter(({a,index})=>(!category || a.category===category.id) && words.every(w=>index.includes(w))).map(({a})=>a);
  function change(v: View, replace=false) {
    if (!replace) history.replaceState({...history.state, guideY:getPageScrollPosition()},"",location.href);
    const state = {...history.state,guideDepth: Number(history.state?.guideDepth||0)+(replace?0:1),guideY:replace?getPageScrollPosition():0};
    if (replace) history.replaceState(state,"",href(v)); else history.pushState(state,"",href(v));
    if (!replace) pendingY.current=0;
    lastHash.current=location.hash+"|"+String(history.state?.guideDepth??0);
    setView(v);
  }
  function follow(e: MouseEvent<HTMLAnchorElement>, v: View) {
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0) return;
    e.preventDefault(); void detailTransition("forward",()=>change(v));
  }
  useEffect(()=>{
    const load=()=>{
      if(lastHash.current===location.hash+"|"+String(history.state?.guideDepth??0))return;
      lastHash.current=location.hash+"|"+String(history.state?.guideDepth??0);
      const next=fromHash(localAiOnly),y=Number(history.state?.guideY)||0;
      const show=()=>{pendingY.current=y;setView(next);};
      if(explicitBack.current){explicitBack.current=false;void detailTransition("back",show);}
      else show();
    };
    load();
    window.addEventListener("popstate",load); window.addEventListener("hashchange",load);
    return ()=>{window.removeEventListener("popstate",load);window.removeEventListener("hashchange",load);};
  },[localAiOnly]);
  useLayoutEffect(()=>{
    const y=pendingY.current;
    if (y!==null) {pendingY.current=null; scrollToPagePosition(y);}
  },[view]);
  const fallback: View | null = localAiOnly ? (article ? {...home,ai:true} : null) : article ? {category:article.category,q:""} : category||view.q||view.ai ? home : null;
  function back(e: MouseEvent<HTMLAnchorElement>){
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0) return;
    if(Number(history.state?.guideDepth)>0){e.preventDefault();explicitBack.current=true;history.back();}
    else if(fallback){e.preventDefault();void detailTransition("back",()=>change(fallback,true));}
    else if(document.referrer && new URL(document.referrer).origin===location.origin && new URL(document.referrer).pathname==="/"){e.preventDefault();history.back();}
  }
  function row(id:string, summary=false) {
    const a=guide.articles.find(x=>x.id===id); if(!a)return null;
    const v={article:id,q:""};
    return <a className="guide-row" key={id} href={href(v)} onClick={e=>follow(e,v)}><span><strong>{a.title}</strong>{summary && <small>{a.purpose}</small>}</span><ChevronRight aria-hidden="true"/></a>;
  }
  return <main className="op-guide" aria-label={localAiOnly?"端末内AI":"操作マニュアル"}>
    <div className="guide-toolbar"><a href={fallback?href(fallback):"/"} aria-label="戻る" onClick={back}><ArrowLeft size={21}/></a><h1>{localAiOnly ? "端末内AI" : article ? "操作マニュアル" : category?.title ?? "操作マニュアル"}</h1></div>
    {article ? <article className="guide-paper">
      <p className="guide-eyebrow">{guide.categories.find(x=>x.id===article.category)?.title}　›　{article.section}</p><h2 className="guide-article-title">{article.title}</h2><p className="guide-lead">{article.purpose}</p>
      <h2>操作手順</h2><ol className="guide-steps">{article.steps.map((s,i)=><li key={i}><span aria-hidden="true">{i+1}</span><div>{s}{article.figure.step===i+1 && <figure><img src={article.figure.src} alt={article.figure.alt} loading="lazy"/><figcaption>画面例 · {article.figure.alt}</figcaption></figure>}</div></li>)}</ol>

      <aside><Lightbulb size={18} aria-hidden="true"/><div><strong>操作のポイント</strong><p>{article.notice}</p></div></aside>
      <h2>関連する操作</h2><div className="guide-list">{article.related.map(id=>row(id))}</div>
    </article> : <div className="guide-paper">

      {!localAiOnly && !category && <a className="guide-start" href="/local-ai">✦ 端末内AIで操作を検索<ChevronRight/></a>}
      {localAiOnly || view.ai ? <ManualRuriSearch onArticle={(e,id)=>follow(e,{article:id,q:""})} articleHref={(id)=>href({article:id,q:""})}/> : <>
      <label className="guide-search"><Search size={19} aria-hidden="true"/><input type="search" aria-label="機能名・操作で検索" placeholder={category ? category.title+"に関する操作を検索" : "機能名・操作で検索"} value={view.q} onChange={e=>change({...view,q:e.target.value},true)}/>{view.q&&<button type="button" aria-label="検索をクリア" onClick={()=>change({...view,q:""},true)}><X size={16}/></button>}</label>
      {category && !words.length ? [...new Set(results.map(a=>a.section))].map(section=><div key={section}><h2>{section}</h2><div className="guide-list">{results.filter(a=>a.section===section).map(a=>row(a.id))}</div></div>) : words.length ? <><h2>検索結果 <small>{results.length}件</small></h2>
        {results.length ? <div className="guide-list">{results.map(a=>row(a.id,true))}</div> : <p role="status">該当する記事はありません。「在庫」「返品」など短い言葉で検索してください。</p>}</>
        : <><h2>はじめに</h2><a className="guide-start" href={href({category:"start",q:""})} onClick={e=>follow(e,{category:"start",q:""})}><BookOpen size={28} aria-hidden="true"/><span><strong>初めてスマホレジ「ぽす」を使う方</strong></span><ChevronRight aria-hidden="true"/></a>
        <h2>機能別ガイド</h2><div className="guide-list">{guide.categories.filter(c=>c.id!=="start").map(c=>{
          const Icon=icons[c.id as keyof typeof icons];const v={category:c.id,q:""};
          return <a href={href(v)} onClick={e=>follow(e,v)} className="guide-row" key={c.id}><i><Icon size={22} aria-hidden="true"/></i><span><strong>{c.title}</strong><small>{c.summary}</small></span><ChevronRight aria-hidden="true"/></a>;})}</div></>}
      </>}
    </div>}
  </main>;
}
