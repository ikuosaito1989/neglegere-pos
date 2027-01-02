"use client";
import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { ArrowLeft, ArrowDown, BookOpen, Menu, SquarePen, Send, Download, Trash2 } from "lucide-react";
import Link from "next/link";
import {ManualFigure} from "./manual-figure";
import { HistoryDrawer,type Thread } from "./history-drawer";
import { ChatModelPicker,type ModelProps } from "./ai-chat-model";
import { RURI_READY,RURI_REVISION,removeRuri,ruriReady,ruriAssetsCached } from "../lib/manual-ruri-model";
import { RuriClient } from "../lib/manual-ruri-client";
import { RuriError,ruriErrorMessage } from "../lib/manual-ruri-error";
import { LoadingCancelButton } from "./loading-cancel-button";
import { Button } from "./button";
import { resizeChatComposer } from "../lib/chat-composer";
import { popQuestion,popReply,useConversationScroll } from "./chat-motion";
import { manualScopeStamp,manualScopeKey,manualThreads,readManualThread,saveManualThread,deleteManualThread,type LocalManualThread,type LocalTurn } from "../lib/manual-ruri-history";
import { createTextSearch } from "../lib/product-search";
import guide from "../public/manual-content/ja.json";

const LIMIT=100;
const unsupported="オフラインAIではこの質問に回答できません。操作方法について質問してください。";
const articleFor=(id?:string)=>guide.articles.find(a=>a.id===id);
// The published usage guide is authoritative for static usage limits. Handle
// explicit question-count requests before semantic retrieval, never a live
// cloud balance. Other operational and store-data requests follow normal search.
function asksQuestionLimit(q:string){
  const normalized=q.normalize("NFKC").toLowerCase();
  const subject=/ai|チャット|質問/;
  const count=/何回|何問|回数|質問数|利用枠|制限|無制限|使い放題|残り|上限/;
  const store=/売上|売り上げ|在庫|会計|返品|商品|取引|販売/;
  return subject.test(normalized)&&count.test(normalized)&&!store.test(normalized);
}
// A narrow guard for requests for actual store figures; how-to questions can
// still retrieve the relevant operation manual. No store data is accessed.
function asksActualData(q:string){
  const operation=/方法|やり方|手順|見方|使い方|どうやって|どうすれば|どこ|設定|登録|確認するには|出力|印刷|変更|編集|削除|操作|できる/.test(q);
  return !operation && /売上|売り上げ|在庫|販売|取引|商品|会計|売れ|稼/.test(q) && /いくら|何円|何個|何件|何点|どれ|一番|最高|最も|今日|昨日|今月|今週|合計|ランキング|教えて|知りたい|調べて/.test(q);
}
export function LocalRuriChat({active=true,onClose,onModel,openHistory,consumeHistory,cloudExhausted}:ModelProps){
  const [ready,setReady]=useState(false),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
  const [downloading,setDownloading]=useState(false);
  const downloadAttempt=useRef<{cancelled:boolean}|null>(null);
  const [scope,setScope]=useState(""),[thread,setThread]=useState<LocalManualThread>(),[turns,setTurns]=useState<LocalTurn[]>([]);
  const [draft,setDraft]=useState(""),[drawer,setDrawer]=useState(false);
  const [animatedQuestion,setAnimatedQuestion]=useState<string>(),[animatedReply,setAnimatedReply]=useState<string>();
  const client=useRef<RuriClient|null>(null),loaded=useRef(false),stamp=useRef(""),generation=useRef(0),locked=useRef(false);
  const chat=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null);
  const {log,away,startTurn,restoreTurns,bottom,onScroll,interrupt}=useConversationScroll(active,turns);
  function stop(){client.current?.close();client.current=null;loaded.current=false;}
  useEffect(()=>{
    let active=true;
    const refresh=async()=>{
      let s:string;try{s=manualScopeStamp();}catch{return;}
      if(s!==stamp.current){stamp.current=s;generation.current++;downloadAttempt.current=null;stop();locked.current=false;setScope("");setBusy(false);setDownloading(false);setThread(undefined);setTurns([]);setDraft("");setDrawer(false);}
      try{const key=await manualScopeKey(s);if(active&&s===stamp.current)setScope(key);}catch{}
      try{const ok=await ruriReady();if(active&&s===stamp.current){setReady(ok);setChecking(false);}}catch{if(active)setChecking(false);}
    };
    void refresh();const check=()=>{void refresh();};
    window.addEventListener("pos-ruri-ready",check);window.addEventListener("storage",check);window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);
    return()=>{active=false;generation.current++;downloadAttempt.current=null;stop();window.removeEventListener("pos-ruri-ready",check);window.removeEventListener("storage",check);window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);};
  },[]);
  useEffect(()=>{if(openHistory&&active&&scope){const frame=requestAnimationFrame(()=>{setDrawer(true);consumeHistory?.();});return()=>cancelAnimationFrame(frame);}},[openHistory,active,scope,consumeHistory]);
  const resizeComposer=useCallback(()=>resizeChatComposer(input.current),[]);
  useLayoutEffect(()=>{resizeComposer();},[draft,ready,resizeComposer]);
  useLayoutEffect(()=>{
    if(!active)return;
    const vv=window.visualViewport;let frame=0;
    const resize=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const el=chat.current;if(!el)return;
        const height=vv?.height??innerHeight;
        el.style.setProperty("--help-height",height+"px");el.style.setProperty("--help-top",(vv?.offsetTop??0)+"px");
        el.toggleAttribute("data-compact",height<520||innerHeight-height>140);
        resizeComposer();
      });
    };
    resize();vv?.addEventListener("resize",resize);vv?.addEventListener("scroll",resize);window.addEventListener("resize",resize);window.addEventListener("scroll",resize,{passive:true});
    return()=>{cancelAnimationFrame(frame);vv?.removeEventListener("resize",resize);vv?.removeEventListener("scroll",resize);window.removeEventListener("resize",resize);window.removeEventListener("scroll",resize);};
  },[active,resizeComposer]);
  const valid=(s:string,n:number)=>{try{return stamp.current===s&&manualScopeStamp()===s&&generation.current===n;}catch{return false;}};
  async function boot(download:boolean,progress?:(file:string)=>void,initializing?:()=>void){
    if(!client.current)client.current=new RuriClient();
    const bootClient=client.current;
    if(!loaded.current){await bootClient.request({operation:"load",download},progress,initializing);if(client.current!==bootClient)throw Error("closed");loaded.current=true;}
  }
  async function download(){
    if(locked.current||!scope)return;if(!navigator.onLine){setStatus("初回ダウンロードには通信が必要です。");return;}
    locked.current=true;setBusy(true);setDownloading(true);setStatus("オフラインAIを使う準備をしています…");stop();const s=stamp.current,n=++generation.current;
    const attempt={cancelled:false};downloadAttempt.current=attempt;
    const owns=()=>downloadAttempt.current===attempt&&valid(s,n);
    const current=()=>owns()&&!attempt.cancelled;
    try{
      await removeRuri();if(!current())return;
      const files=new Set<string>();
      await boot(true,(file)=>{if(current()){files.add(file);setStatus("使う準備をしています… "+files.size+" / 4");}},()=>{if(current())setStatus("端末内のAIを初期化しています…");});
      if(!current())return;
      const cached=await ruriAssetsCached();if(!current())return;if(!cached)throw new RuriError("storage");
      localStorage.setItem(RURI_READY,RURI_REVISION);setReady(true);setStatus("");
    }catch(error){
      if(owns()&&!attempt.cancelled){stop();setReady(false);setStatus("オフラインAIを使えるようにできませんでした。"+ruriErrorMessage(error));}
    }finally{
      if(owns()){
        downloadAttempt.current=null;
        if(attempt.cancelled){stop();setReady(false);setStatus("ダウンロードを中止しました。もう一度準備できます。");}
        locked.current=false;setBusy(false);setDownloading(false);
      }
    }
  }
  function cancelDownload(){
    const attempt=downloadAttempt.current;if(!attempt||attempt.cancelled)return;
    attempt.cancelled=true;setDownloading(false);setStatus("ダウンロードを中止しています…");stop();
  }
  async function remove(){
    if(locked.current)return;locked.current=true;setBusy(true);stop();
    try{await removeRuri();setReady(false);setStatus("オフラインAIのデータを削除しました。チャット履歴は残っています。");}
    catch(error){setReady(false);setStatus("データを削除できませんでした。"+ruriErrorMessage(error));}
    finally{locked.current=false;setBusy(false);}
  }
  function fresh(){if(locked.current)return;setThread(undefined);setTurns([]);setDraft("");setDrawer(false);restoreTurns();setAnimatedQuestion(undefined);setAnimatedReply(undefined);}
  async function select(id?:string){if(!id){fresh();return;}const s=stamp.current,n=generation.current;const row=await readManualThread(scope,id);if(!valid(s,n))throw Error("scope");setThread(row);setTurns(row.messages);setDrawer(false);setDraft("");restoreTurns();setAnimatedQuestion(undefined);setAnimatedReply(undefined);}
  async function load(search:string,offset:number){const s=stamp.current,n=generation.current;const scoped=await manualThreads(scope);if(!valid(s,n))throw Error("scope");const ordered=scoped.sort((a,b)=>b.updated.localeCompare(a.updated)||a.id.localeCompare(b.id));const rows=createTextSearch(ordered,t=>[t.title]).search(search);return {threads:rows.slice(offset,offset+20),more:rows.length>offset+20,locked:false};}
  async function modify(t:Thread,title?:string){const s=stamp.current,n=generation.current;if(!valid(s,n))throw Error("scope");if(!title){await deleteManualThread(scope,t.id);if(valid(s,n)&&thread?.id===t.id)fresh();return;}const row=await readManualThread(scope,t.id);if(!valid(s,n))throw Error("scope");const next={...row,title,revision:row.revision+1,updated:new Date().toISOString()};await saveManualThread(scope,next);if(valid(s,n)&&thread?.id===t.id)setThread(next);}
  async function persist(rows:LocalTurn[],s:string,n:number){
    if(!valid(s,n))return;
    const next={id:thread?.id??crypto.randomUUID(),scope,title:thread?.title??rows[0]?.q.slice(0,40)??"新しいチャット",updated:new Date().toISOString(),revision:(thread?.revision??0)+1,messages:rows};
    setTurns(rows);setThread(next);try{await saveManualThread(scope,next);}catch{if(valid(s,n))setStatus("端末内の履歴を保存できません。空き容量をご確認ください。");}
  }
  async function ask(){
    const q=draft.trim();if(!ready||!scope||locked.current||!q||Array.from(q).length>LIMIT)return;
    const prior=turns.filter(t=>t.article||t.choices||t.unavailable||t.error);
    if(prior.length>=LIMIT){setStatus("新しいチャットを開いてください。");return;}
    const s=stamp.current,n=++generation.current,id=crypto.randomUUID();

    locked.current=true;setBusy(true);setStatus("");if(document.documentElement.hasAttribute("data-pos-touch-focus"))input.current?.blur();setDraft("");startTurn(id);setAnimatedQuestion(id);setAnimatedReply(undefined);setTurns([...prior,{id,q}]);
    try{
      let result:LocalTurn={id,q,unavailable:true};
      if(asksQuestionLimit(q)){
        result={id,q,article:"ai-chat-usage"};
      }else if(!asksActualData(q)){
        await boot(false);if(!valid(s,n))return;
        const r=await client.current!.request({operation:"search",query:q});if(!valid(s,n))return;
        const ids=(r.results??[]).filter(x=>articleFor(x));const scores=r.scores??[];
        if(ids.length){
          // Close semantic matches are presented as clarification rather than
          // asserting the wrong manual. On confirmation use the original steps.
          if(ids.length===1||(scores.length>=2&&scores[0]>=0.84&&scores[0]-scores[1]>=0.012))result={id,q,article:ids[0]};
          else result={id,q,choices:ids.slice(0,5)};
        }
      }
      setAnimatedReply(id);await persist([...prior,result],s,n);
    }catch(error){if(valid(s,n)){stop();setAnimatedReply(id);await persist([...prior,{id,q,error:true}],s,n);
      if(valid(s,n)&&error instanceof RuriError&&["integrity","offline-cache","storage"].includes(error.reason)){localStorage.removeItem(RURI_READY);setReady(false);setStatus(ruriErrorMessage(error));}
    }}
    finally{if(valid(s,n)){locked.current=false;setBusy(false);}}
  }
  async function choose(turn:LocalTurn,article:string){
    if(locked.current||!turn.choices?.includes(article)||!articleFor(article))return;
    const s=stamp.current,n=generation.current;if(turns.at(-1)?.id===turn.id)startTurn(turn.id);await persist(turns.map(t=>t.id===turn.id?{id:t.id,q:t.q,article}:t),s,n);
  }
  const usable=Boolean(scope&&ready);
  return <div className="help-chat local-ruri-chat" data-chat-model="local" ref={chat} data-active={active?"":undefined}>
    <header>{onClose?<button className="help-back" type="button" data-back="screen" aria-label="「ぽす」へ戻る" onClick={onClose}><ArrowLeft/></button>:<Link href="/" data-back="screen" aria-label="「ぽす」へ戻る"><ArrowLeft/></Link>}<ChatModelPicker model="local" change={onModel} disabled={busy||Boolean(draft.trim())} cloudExhausted={cloudExhausted}/>
      <button aria-label="チャット履歴" disabled={!scope||busy} onClick={()=>setDrawer(true)}><Menu size={23}/></button>
      <button className="new-thread" aria-label="新しいチャット" disabled={!scope||busy} onClick={fresh}><SquarePen size={20}/></button>
    </header>
    <div className="thread-context" title={thread?.title??"新しいチャット"}><BookOpen size={15} aria-hidden="true"/><b>操作案内のみ</b><span className="chat-mode-scope">通信不要</span></div>
    {cloudExhausted&&<small role="status" className="chat-quota-notice">クラウドAIは本日の質問回数に達しました。翌日0時（日本時間）以降に再確認します。</small>}
    {status&&<div className="loading-status-row local-ruri-status"><small role="status">{status}</small>{downloading&&<LoadingCancelButton label="ダウンロードを中止" onCancel={cancelDownload}/>}</div>}
    <div ref={log} role="log" className="conversation" onScroll={e=>onScroll(e.currentTarget)} onWheel={interrupt} onTouchStart={interrupt}>
      {!turns.length?<div className="welcome"><span className="star">✦</span><h2>今日は何をお手伝いしますか？</h2><p>オフラインAIに使い方を質問できます。<br/>店舗の売上金額・在庫数などには回答できません。</p>
      {!checking&&!ready?<button disabled={!scope||busy} onClick={()=>void download()}><Download size={20}/>オフラインAIを使えるようにする（約60MB）</button>:<><button disabled={!usable||busy} onClick={()=>setDraft("商品を登録するには？")}><BookOpen size={20}/>商品を登録するには？</button><button disabled={!usable||busy} onClick={()=>setDraft("値札を作りたい")}>値札を作りたい</button></>}
      </div>:<strong><span className="star">✦</span>「ぽす」AIチャット</strong>}
      {turns.map(t=>{const a=articleFor(t.article);return <div key={t.id} data-turn-id={t.id}><p className="mine" ref={animatedQuestion===t.id?popQuestion:undefined}>{t.q}</p>
      {a?<div className="reply" ref={animatedReply===t.id?popReply:undefined}><p className="chat-manual-title">{a.title}</p><p className="chat-manual-purpose">{a.purpose}</p><ol className="chat-manual-steps">{a.steps.map((step,i)=><li key={i}>{step}{a.figure.step===i+1&&<ManualFigure articleId={a.id} localOnly chat/>}</li>)}</ol>{a.notice&&<p className="chat-answer-note">{a.notice}</p>}<a href={"/manual#article="+encodeURIComponent(a.id)} target={onClose?"_blank":undefined} rel={onClose?"noopener noreferrer":undefined}>操作マニュアルを見る →</a></div>:
      t.choices?<div className="reply" ref={animatedReply===t.id?popReply:undefined}>もしかして、次の操作についてですか？<div className="local-ruri-choices">{t.choices.map(id=><button key={id} type="button" disabled={busy} onClick={()=>void choose(t,id)}>{articleFor(id)?.title}</button>)}</div></div>:
      t.unavailable?<div className="reply" ref={animatedReply===t.id?popReply:undefined}>{unsupported}</div>:t.error?<div className="reply help-failed" ref={animatedReply===t.id?popReply:undefined}><p role="alert">回答を探せませんでした。端末の状態を確認するか、操作マニュアルをご覧ください。</p><button disabled={busy} onClick={()=>setDraft(t.q)}>質問を入力欄に戻す</button></div>:
      <div className="reply help-typing" role="status" aria-label="オフラインAIが処理中"><span/><span/><span/></div>}</div>})}
    </div>
    <footer>{away&&turns.length>0&&<button className="jump-latest" aria-label="最新の返信へ" onClick={()=>bottom()}><ArrowDown size={19}/></button>}
      {drawer&&scope&&<HistoryDrawer model="local" switchModel={m=>onModel(m,true)} shop="オフラインAI" current={thread?.id} load={load} select={select} modify={modify} close={()=>setDrawer(false)}/>}
      {ready?<form onSubmit={e=>{e.preventDefault();void ask();}}><small>質問は外部AIに送信しません。<span className="chat-privacy-detail">履歴は端末内だけに保存します。</span>使い方の案内のみ対応（売上分析はクラウドAI）。</small>
        <div className="help-composer"><textarea ref={input} rows={1} aria-label="質問" value={draft} disabled={!usable||busy} placeholder="使い方を質問" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&!e.shiftKey&&(!document.documentElement.hasAttribute("data-pos-touch-focus")||e.ctrlKey||e.metaKey)){e.preventDefault();void ask();}}}/><div className="help-composer-actions"><button type="submit" aria-label="送信" disabled={!usable||busy||!draft.trim()||Array.from(draft).length>LIMIT}><Send size={20}/></button></div></div>
        <small className="chat-composer-counts"><span className="chat-question-quota">質問回数制限なし</span><span className="chat-character-count" data-over-limit={Array.from(draft).length>LIMIT?"":undefined}>{Array.from(draft).length}/{LIMIT}文字</span></small>
        {Array.from(draft).length>LIMIT&&<small className="chat-character-error" role="status">100文字以内にしてください</small>}</form>:<div>{!checking&&turns.length>0&&<Button type="button" variant="outline" className="w-full" disabled={!scope||busy} onClick={()=>void download()}><Download size={20} aria-hidden="true"/>オフラインAIを使えるようにする（約60MB）</Button>}<p>準備ができると、通信なしでも使えます。</p></div>}
      {ready&&<div className="local-ruri-footer-actions"><button type="button" disabled={busy} onClick={()=>void remove()}><Trash2 size={13}/>オフラインAIのデータを削除</button><a href="/ruri-license.txt" target="_blank" rel="noopener noreferrer">使用技術・ライセンス</a></div>}
    </footer>
  </div>;
}
