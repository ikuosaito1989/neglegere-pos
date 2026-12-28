"use client";
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import Link from "next/link";
import {ArrowLeft,Menu,SquarePen,Store,Send,BookOpen,ArrowDown} from "lucide-react";
import {HistoryDrawer,type Thread} from "./history-drawer";
import {LocalModelClient,checkModelCache,localReady,subscribeMode,mode} from "../lib/local-ai-model";
import {localScope,assertLocalScope,localQuery,listLocalThreads,readLocalThread,saveLocalThread,removeLocalThread,type LocalScope,type LocalThread,type LocalMessage} from "../lib/local-ai-data";
import {localPlan,plannerPrompt,localManual,explainPrompt,manualPrompt,manualChoice,manualCandidates} from "../lib/local-ai-planner";
import {describeStoreQuery} from "../lib/query-runtime";
import {confirmAction} from "./confirmation-dialog";
import {protectStoreText} from "../lib/help-privacy";
import {remoteId,useShared} from "../lib/shared";
import "../app/help/help.css";

const limitation="質問の条件を正確に特定できなかったため、回答できません。質問を具体的にしてください。";
const modelError="端末内AIを起動できないか、処理を完了できませんでした。設定でモデルを確認してください。外部AIには送信していません。";
function currentDay(){return new Date(Date.now()+9*3600000).toISOString().slice(0,10);}
export default function LocalHelpChat({active=true,onClose}:{active?:boolean;onClose?:()=>void}){
 const [scope,setScope]=useState<LocalScope>(),[thread,setThread]=useState<LocalThread>(),[messages,setMessages]=useState<LocalMessage[]>([]),[draft,setDraft]=useState(""),[busy,setBusy]=useState(false),[drawer,setDrawer]=useState(false),[ready,setReady]=useState(false),[status,setStatus]=useState(""),[away,setAway]=useState(false);
 const client=useRef<LocalModelClient|null>(null),generation=useRef(0),scopeRef=useRef<LocalScope|undefined>(undefined),scopeBusy=useRef(false),lock=useRef(false),chat=useRef<HTMLDivElement>(null),log=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),replyStart=useRef<string|null>(null);
 const stop=useCallback(()=>{generation.current++;client.current?.close();client.current=null;lock.current=false;setBusy(false);},[]);
 const clear=useCallback(()=>{
  stop();scopeRef.current=undefined;setScope(undefined);setThread(undefined);setMessages([]);setDraft("");setDrawer(false);
 },[stop]);
 const refreshScope=useCallback(async()=>{
  if(!active||document.hidden||scopeBusy.current)return;
  const seq=generation.current;scopeBusy.current=true;
  try{
   const next=await localScope();if(seq!==generation.current)return;
   const old=scopeRef.current;
   if(!old||old.key!==next.key||old.stamp!==next.stamp){
    if(old){generation.current++;client.current?.close();client.current=null;lock.current=false;setBusy(false);setThread(undefined);setMessages([]);setDraft("");setDrawer(false);}
    scopeRef.current=next;setScope(next);
    const id=generation.current;
    try{const rows=await listLocalThreads(next);if(id===generation.current&&scopeRef.current?.key===next.key){setThread(rows[0]);setMessages(rows[0]?.messages??[]);}}catch{if(id===generation.current)setStatus("端末内の履歴を読み込めません。");}
   }else{
    if(old.canQuery&&!next.canQuery){
      generation.current++;client.current?.close();client.current=null;lock.current=false;setBusy(false);
      setThread(undefined);setMessages([]);setDraft("");setDrawer(false);
    }
    scopeRef.current=next;setScope(next);
   }
   setReady(await checkModelCache());setStatus("");
  }catch{
   if(seq===generation.current){generation.current++;client.current?.close();client.current=null;lock.current=false;scopeRef.current=undefined;setScope(undefined);setThread(undefined);setMessages([]);setDraft("");setDrawer(false);setBusy(false);setStatus("店舗の同期状況と権限を確認してください。");}
  }finally{scopeBusy.current=false;}
 },[active]);
 useEffect(()=>{
  if(!active)return;
  queueMicrotask(()=>void refreshScope());
  const stopAndRefresh=()=>{clear();if(!document.hidden)void refreshScope();};
  const storage=(e:StorageEvent)=>{if(!e.key||e.key==="pos.remote"||e.key==="pos.session"||e.key.startsWith("neglegere-pos:"))stopAndRefresh();};
  const timer=setInterval(()=>void refreshScope(),5000);
  const un=useShared.subscribe((s,old)=>{
   if(s.active?.id!==old.active?.id||s.active?.role!==old.active?.role||s.error!==old.error||s.offline!==old.offline||s.pendingCount!==old.pendingCount||s.account!==old.account)void refreshScope();
  });
  const modeChange=()=>{if(mode()!=="local")stopAndRefresh();else void refreshScope();};
  const visible=()=>{if(document.hidden)clear();else void refreshScope();};
  document.addEventListener("visibilitychange",visible);window.addEventListener("storage",storage);window.addEventListener("offline",refreshScope);window.addEventListener("online",refreshScope);
  const unsubMode=subscribeMode(modeChange);
  return()=>{clearInterval(timer);un();unsubMode();document.removeEventListener("visibilitychange",visible);window.removeEventListener("storage",storage);window.removeEventListener("offline",refreshScope);window.removeEventListener("online",refreshScope);generation.current++;client.current?.close();client.current=null;scopeRef.current=undefined;lock.current=false;};
 },[active,refreshScope,clear]);
 useLayoutEffect(()=>{
  const editor=input.current;if(editor){editor.style.height="0px";editor.style.height=editor.scrollHeight+"px";}
 },[draft]);
 useLayoutEffect(()=>{
  if(!active)return;const vv=window.visualViewport;
  const resize=()=>{if(!chat.current)return;chat.current.style.setProperty("--help-height",(vv?.height??innerHeight)+"px");chat.current.style.setProperty("--help-top",(vv?.offsetTop??0)+"px");};
  resize();vv?.addEventListener("resize",resize);vv?.addEventListener("scroll",resize);window.addEventListener("resize",resize);
  return()=>{vv?.removeEventListener("resize",resize);vv?.removeEventListener("scroll",resize);window.removeEventListener("resize",resize);};
 },[active]);
 useLayoutEffect(()=>{
  const n=log.current;if(!n)return;
  const last=n.lastElementChild as HTMLElement|null;
  if(replyStart.current&&last?.dataset.turnId===replyStart.current&&last.querySelector(".reply:not(.help-typing)")){
   n.scrollTop=Math.max(0,last.offsetTop-n.offsetTop);replyStart.current=null;
  }else if(!away)n.scrollTop=n.scrollHeight;
 },[messages,busy,away]);
 function fresh(){setThread(undefined);setMessages([]);setDraft("");setDrawer(false);setAway(false);}
 async function select(id?:string){if(!scope||!id){fresh();return;}const t=await readLocalThread(scope,id);setThread(t);setMessages(t.messages);setDrawer(false);setDraft("");setAway(false);}
 async function load(search:string,offset:number){if(!scope)throw Error();const rows=(await listLocalThreads(scope)).filter(t=>t.title.includes(search));return {threads:rows.slice(offset,offset+20),more:rows.length>offset+20,locked:false};}
 async function modify(t:Thread,title?:string){if(!scope)throw Error();if(!title){await removeLocalThread(scope,t.id);if(thread?.id===t.id)fresh();return;}const row=await readLocalThread(scope,t.id);const changed={...row,title,revision:row.revision+1,updated:new Date().toISOString()};await saveLocalThread(scope,changed);if(thread?.id===t.id)setThread(changed);}
 async function ask(){
  if(!scope||!ready||lock.current||busy||!draft.trim()||Array.from(draft).length>100)return;
  if(messages.length>=100){setStatus("このチャットの上限です。新しいチャットを開いてください。");return;}
  const captured=scope;const n=++generation.current;const q=draft.trim(),id=crypto.randomUUID();lock.current=true;setBusy(true);setAway(false);replyStart.current=id;setDraft("");setStatus("");
  const prior=messages.filter(m=>m.answer);
  const pending=[...prior,{id,q}];setMessages(pending);
  let answer:LocalMessage={id,q,answer:limitation};
  try{
   const checked=await assertLocalScope(captured);
   const protectedQuestion=protectStoreText(q,useShared.getState().account?.stores??[],remoteId);
   if(protectedQuestion.other){answer={id,q,answer:"店舗の集計は今開いている店舗だけ確認できます。"};}
   else{
    if(!client.current){const backend=localReady();if(!backend)throw Error("model");client.current=new LocalModelClient();await client.current.load(backend,false);}
    if(n!==generation.current||mode()!=="local")throw Error("scope");
    const history=prior.slice(-3).map(m=>m.q).map(v=>protectStoreText(v,useShared.getState().account?.stores??[],remoteId)).filter(v=>!v.other).map(v=>v.text);
    const plan=localPlan(await client.current.ask(plannerPrompt(currentDay(),checked.canQuery),"質問: "+protectedQuestion.text+"\n直近の質問: "+history.join(" / ")),protectedQuestion.text,history);
    await assertLocalScope(captured);
    if(plan.kind==="manual"){
     const candidates=manualCandidates(q);
     const article=plan.article??manualChoice(await client.current.ask(manualPrompt(q),q),q);
     await assertLocalScope(captured);
     if(article)answer={id,q,answer:localManual(article),article};
     else if(candidates.length===1)answer={id,q,answer:localManual(candidates[0].id),article:candidates[0].id};
     else answer={id,q,answer:candidates.length?"該当する操作をマニュアルで確認してください。\n"+candidates.map(a=>a.title).join("\n"):"操作マニュアルで該当する質問を確認できませんでした。",article:candidates[0]?.id};
    }
    else if(plan.kind==="query"&&checked.canQuery){
     if(plan.query.confirm){answer={id,q,answer:"条件を確認させてください。もしかして「"+describeStoreQuery(plan.query).slice(0,220)+"」という意味ですか？"};}
     else if(!await confirmAction("端末内AIが作成した集計条件を確認してください。\n"+describeStoreQuery(plan.query)+"\n最大 "+plan.query.limit+" 件\nこの条件で集計しますか？")){
      answer={id,q,answer:"集計をキャンセルしました。条件を変えて質問できます。"};
     }else {
      if(n!==generation.current||mode()!=="local")throw Error("scope");
      const exact=await localQuery(plan.query,captured);
      answer={id,q,answer:exact};
      // The exact deterministic result remains authoritative; optional commentary is separately labeled.
      if(!exact.includes("回答できません")&&exact.length<1600){
       try{
        const note=await client.current.ask(explainPrompt(),"質問: "+q+"\n集計結果: "+exact);
        await assertLocalScope(captured,true);
        if(note.length<=180&&!/[\d￥¥]/.test(note)&&!note.includes("回答できません"))answer.note=note;
       }catch{/* Keep the exact answer, never substitute a model-generated number. */}
      }
     }
    }else if(!checked.canQuery&&captured.role!=="local"){answer={id,q,answer:"店舗分析は同期済みの管理者のみ利用できます。操作方法は質問できます。"};}
   }
   await assertLocalScope(captured);
   if(n!==generation.current||mode()!=="local")return;
   const rows=[...prior,answer];
   setMessages(rows);
   const next:LocalThread={id:thread?.id??crypto.randomUUID(),scope:captured.key,title:thread?.title??q.slice(0,40),updated:new Date().toISOString(),revision:(thread?.revision??0)+1,messages:rows};
   try{await saveLocalThread(captured,next);if(n===generation.current)setThread(next);}catch{if(n===generation.current)setStatus("端末内の履歴を保存できません。容量をご確認ください。");}
  }catch{
   client.current?.close();client.current=null;
   if(n===generation.current&&mode()==="local"){
    try{await assertLocalScope(captured);setMessages([...prior,{id,q,error:modelError}]);}catch{setMessages([]);setThread(undefined);setStatus("店舗の同期・権限を確認してください。");}
   }
  }finally{if(n===generation.current){setBusy(false);lock.current=false;}}
 }
 const usable=Boolean(scope&&ready);
 return <div className="help-chat" ref={chat} data-active={active?"":undefined}>
  <header>{onClose?<button className="help-back" aria-label="「ぽす」へ戻る" onClick={onClose}><ArrowLeft/></button>:<Link href="/" aria-label="「ぽす」へ戻る"><ArrowLeft/></Link>}
    <b>AIヘルプ</b><span className="local-ai-mode-badge">端末内AI</span>
    <button aria-label="チャット履歴" disabled={!usable||busy} onClick={()=>setDrawer(true)}><Menu size={23}/></button>
    <button className="new-thread" aria-label="新しいチャット" disabled={!usable||busy} onClick={fresh}><SquarePen size={20}/></button>
  </header>
  <div className="thread-context"><Store size={15}/><b>{scope?.name??"店舗を確認中"}</b><span>{thread?.title??"新しいチャット"}</span></div>
  {scope?.offline&&<small role="status" className="local-ai-offline-note">{scope.role==="local"?"オフライン・端末内データを利用":"オフライン・最終同期時点のデータです（最新ではありません）"+(scope.lastSync?" "+new Date(scope.lastSync).toLocaleString("ja-JP"):"")}</small>}
  {scope&&!scope.canQuery&&<small className="local-ai-offline-note">操作案内のみ利用できます。店舗分析には管理者の権限と同期済みデータが必要です。</small>}
  {status&&<small role="alert">{status}</small>}
  <div ref={log} role="log" className="conversation" onScroll={e=>{const n=e.currentTarget;setAway(n.scrollHeight-n.clientHeight-n.scrollTop>48);}}>
   {!messages.length?<div className="welcome"><span className="star">✦</span><h2>今日は何をお手伝いしますか？</h2><p>端末内のAIに質問できます。<br/>オフラインでも利用できます。</p><button disabled={!usable||busy} onClick={()=>setDraft("値札を作りたい")}><BookOpen size={20}/>値札を作りたい</button><button disabled={!usable||busy||!scope?.canQuery} onClick={()=>setDraft("今日の売上を教えて")}>今日の売上を教えて</button></div>:<strong><span className="star">✦</span>「ぽす」AIヘルプ</strong>}
   {messages.map(m=><div key={m.id} data-turn-id={m.id}><p className="mine">{m.q}</p>{m.answer?<div className="reply" style={{whiteSpace:"pre-line"}}>{m.answer}{m.note&&<aside className="local-ai-comment"><b>AIの補足（参考）</b><p>{m.note}</p></aside>}{m.article&&<a href={"/manual#article="+encodeURIComponent(m.article)} target={onClose?"_blank":undefined} rel="noopener noreferrer">関連するマニュアル →</a>}</div>:m.error?<div className="reply help-failed"><p role="alert">{m.error}</p><button onClick={()=>setDraft(m.q)} disabled={busy}>質問を入力欄に戻す</button></div>:<div className="reply help-typing" role="status" aria-label="端末内AIが処理中"><span/><span/><span/></div>}</div>)}
  </div>
  <footer>{away&&messages.length>0&&<button className="jump-latest" aria-label="最新の返信へ" onClick={()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;setAway(false);}}><ArrowDown size={19}/></button>}
    {drawer&&scope&&<HistoryDrawer shop={scope.name} current={thread?.id} load={load} select={select} modify={modify} close={()=>setDrawer(false)}/>}
    {ready?<form onSubmit={e=>{e.preventDefault();void ask();}}><small>端末内で処理されます。質問・店舗データは外部AIに送信しません。履歴はこの端末に保存されます。</small><div className="help-composer"><textarea ref={input} rows={1} aria-label="質問" value={draft} disabled={!usable||busy} placeholder="使い方・売上・在庫を質問" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&!e.shiftKey&&(!document.documentElement.hasAttribute("data-pos-touch-focus")||e.ctrlKey||e.metaKey)){e.preventDefault();void ask();}}}/><div className="help-composer-actions"><button type="submit" aria-label="送信" disabled={!usable||busy||!draft.trim()||Array.from(draft).length>100}><Send size={20}/></button></div></div><small><span style={{float:"left"}}>質問回数制限なし</span>{Array.from(draft).length}/100</small></form>:<p>端末内AIのモデルがありません。「設定」のAIヘルプの利用モードからダウンロードしてください。</p>}
  </footer>
 </div>;
}
