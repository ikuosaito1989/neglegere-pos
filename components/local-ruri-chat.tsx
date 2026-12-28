"use client";
import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { ArrowLeft, ArrowDown, BookOpen, Menu, SquarePen, Send, Download, Trash2 } from "lucide-react";
import Link from "next/link";
import { HistoryDrawer,type Thread } from "./history-drawer";
import { ChatModelPicker,type ModelProps } from "./ai-chat-model";
import { RURI_READY,RURI_REVISION,removeRuri,ruriReady } from "../lib/manual-ruri-model";
import { RuriClient } from "../lib/manual-ruri-client";
import { resizeChatComposer } from "../lib/chat-composer";
import { manualScopeStamp,manualScopeKey,manualThreads,readManualThread,saveManualThread,deleteManualThread,type LocalManualThread,type LocalTurn } from "../lib/manual-ruri-history";
import guide from "../public/manual-content/ja.json";

const LIMIT=100;
const unsupported="オフラインAIではこの質問に回答できません。操作方法について質問してください。";
const articleFor=(id?:string)=>guide.articles.find(a=>a.id===id);
// A narrow guard for requests for actual store figures; how-to questions can
// still retrieve the relevant operation manual. No store data is accessed.
function asksActualData(q:string){
  const operation=/方法|やり方|手順|見方|使い方|どうやって|どうすれば|どこ|設定|登録|確認するには|出力|印刷|変更|編集|削除|操作|できる/.test(q);
  return !operation && /売上|売り上げ|在庫|販売|取引|商品|会計|売れ|稼/.test(q) && /いくら|何円|何個|何件|何点|どれ|一番|最高|最も|今日|昨日|今月|今週|合計|ランキング|教えて|知りたい|調べて/.test(q);
}
export function LocalRuriChat({active=true,onClose,onModel,openHistory,consumeHistory,cloudExhausted}:ModelProps){
  const [ready,setReady]=useState(false),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
  const [scope,setScope]=useState(""),[thread,setThread]=useState<LocalManualThread>(),[turns,setTurns]=useState<LocalTurn[]>([]);
  const [draft,setDraft]=useState(""),[drawer,setDrawer]=useState(false),[away,setAway]=useState(false);
  const client=useRef<RuriClient|null>(null),loaded=useRef(false),stamp=useRef(""),generation=useRef(0),locked=useRef(false);
  const chat=useRef<HTMLDivElement>(null),log=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),replyStart=useRef<string|undefined>(undefined);
  const follow=useRef(true),previousTop=useRef(0);
  const bottom=useCallback(()=>{
    const node=log.current;if(!node)return;
    node.scrollTop=node.scrollHeight;previousTop.current=node.scrollTop;follow.current=true;setAway(false);
  },[]);
  function stop(){client.current?.close();client.current=null;loaded.current=false;}
  useEffect(()=>{
    let active=true;
    const refresh=async()=>{
      let s:string;try{s=manualScopeStamp();}catch{return;}
      if(s!==stamp.current){stamp.current=s;generation.current++;stop();locked.current=false;setScope("");setBusy(false);setThread(undefined);setTurns([]);setDraft("");setDrawer(false);}
      try{const key=await manualScopeKey(s);if(active&&s===stamp.current)setScope(key);}catch{}
      try{const ok=await ruriReady();if(active&&s===stamp.current){setReady(ok);setChecking(false);}}catch{if(active)setChecking(false);}
    };
    void refresh();const check=()=>{void refresh();};
    window.addEventListener("storage",check);window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);
    return()=>{active=false;generation.current++;stop();window.removeEventListener("storage",check);window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);};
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
  useLayoutEffect(()=>{
    const node=log.current;if(!active||!node)return;
    if(!turns.length){node.scrollTop=0;previousTop.current=0;follow.current=true;replyStart.current=undefined;return;}
    let frame=0;
    const align=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const last=node.lastElementChild as HTMLElement|null;
        const reply=replyStart.current&&last?.dataset.turnId===replyStart.current?last.querySelector<HTMLElement>(".reply:not(.help-typing)"):null;
        if(reply){
          replyStart.current=undefined;
          if(follow.current){
            const top=reply.getBoundingClientRect().top-node.getBoundingClientRect().top+node.scrollTop;
            const end=Math.max(0,node.scrollHeight-node.clientHeight);
            if(top<end+8){
              node.scrollTop=Math.max(0,top-8);previousTop.current=node.scrollTop;
              follow.current=false;setAway(end-node.scrollTop>40);return;
            }
          }
        }
        if(follow.current)bottom();
        else setAway(node.scrollHeight-node.clientHeight-node.scrollTop>40);
      });
    };
    align();
    const observer=new ResizeObserver(align);observer.observe(node);if(node.lastElementChild)observer.observe(node.lastElementChild);
    return()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[turns,busy,active,bottom]);
  const valid=(s:string,n:number)=>{try{return stamp.current===s&&manualScopeStamp()===s&&generation.current===n;}catch{return false;}};
  async function boot(download:boolean,progress?:(file:string)=>void){
    if(!client.current)client.current=new RuriClient();
    if(!loaded.current){await client.current.request({operation:"load",download},progress);loaded.current=true;}
  }
  async function download(){
    if(locked.current||!scope)return;if(!navigator.onLine){setStatus("初回ダウンロードには通信が必要です。");return;}
    locked.current=true;setBusy(true);setStatus("モデルを準備しています…");stop();const s=stamp.current,n=++generation.current;
    try{await removeRuri();const files=new Set<string>();await boot(true,(file)=>{if(valid(s,n)){files.add(file);setStatus("モデルを準備中… "+files.size+" / 4");}});
      if(!valid(s,n))return;localStorage.setItem(RURI_READY,RURI_REVISION);if(!await ruriReady())throw Error("cache");setReady(true);setStatus("");
    }catch{stop();if(valid(s,n)){setReady(false);setStatus("モデルを準備できませんでした。端末・通信・空き容量をご確認ください。");}}
    finally{if(valid(s,n)){locked.current=false;setBusy(false);}}
  }
  async function remove(){if(locked.current)return;stop();await removeRuri().catch(()=>undefined);setReady(false);setStatus("モデルを削除しました。チャット履歴は残っています。");}
  function fresh(){if(locked.current)return;setThread(undefined);setTurns([]);setDraft("");setDrawer(false);follow.current=true;replyStart.current=undefined;setAway(false);}
  async function select(id?:string){if(!id){fresh();return;}const s=stamp.current,n=generation.current;const row=await readManualThread(scope,id);if(!valid(s,n))throw Error("scope");setThread(row);setTurns(row.messages);setDrawer(false);setDraft("");follow.current=true;replyStart.current=undefined;setAway(false);}
  async function load(search:string,offset:number){const s=stamp.current,n=generation.current;const rows=(await manualThreads(scope)).filter(t=>t.title.includes(search));if(!valid(s,n))throw Error("scope");return {threads:rows.slice(offset,offset+20),more:rows.length>offset+20,locked:false};}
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
    locked.current=true;setBusy(true);setStatus("");setDraft("");follow.current=true;setAway(false);replyStart.current=id;setTurns([...prior,{id,q}]);
    try{
      let result:LocalTurn={id,q,unavailable:true};
      if(!asksActualData(q)){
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
      await persist([...prior,result],s,n);
    }catch{stop();if(valid(s,n))await persist([...prior,{id,q,error:true}],s,n);}
    finally{if(valid(s,n)){locked.current=false;setBusy(false);}}
  }
  async function choose(turn:LocalTurn,article:string){
    if(locked.current||!turn.choices?.includes(article)||!articleFor(article))return;
    const s=stamp.current,n=generation.current;await persist(turns.map(t=>t.id===turn.id?{id:t.id,q:t.q,article}:t),s,n);
  }
  const usable=Boolean(scope&&ready);
  return <div className="help-chat local-ruri-chat" ref={chat} data-active={active?"":undefined}>
    <header>{onClose?<button className="help-back" type="button" aria-label="「ぽす」へ戻る" onClick={onClose}><ArrowLeft/></button>:<Link href="/" aria-label="「ぽす」へ戻る"><ArrowLeft/></Link>}<ChatModelPicker model="local" change={onModel} disabled={busy||Boolean(draft.trim())} cloudExhausted={cloudExhausted}/>
      <button aria-label="チャット履歴" disabled={!scope||busy} onClick={()=>setDrawer(true)}><Menu size={23}/></button>
      <button className="new-thread" aria-label="新しいチャット" disabled={!scope||busy} onClick={fresh}><SquarePen size={20}/></button>
    </header>
    <div className="thread-context"><BookOpen size={15}/><b>操作案内専用</b><span>{thread?.title??"新しいチャット"}</span></div>
    {cloudExhausted&&<small role="status" className="chat-quota-notice">クラウドAIは本日の利用枠に達しました。翌日0時（日本時間）以降に再確認します。</small>}
    {status&&<small role="status" className="local-ruri-status">{status}</small>}
    <div ref={log} role="log" className="conversation" onScroll={e=>{const n=e.currentTarget;const far=n.scrollHeight-n.clientHeight-n.scrollTop>48;if(!far)follow.current=true;else if(n.scrollTop<previousTop.current-1)follow.current=false;previousTop.current=n.scrollTop;setAway(far&&!follow.current);}}>
      {!turns.length?<div className="welcome"><span className="star">✦</span><h2>今日は何をお手伝いしますか？</h2><p>オフラインAIに使い方を質問できます。<br/>店舗の売上金額・在庫数などには回答できません。</p>
      {!checking&&!ready?<button disabled={!scope||busy} onClick={()=>void download()}><Download size={20}/>モデルをダウンロード（約60MB）</button>:<><button disabled={!usable||busy} onClick={()=>setDraft("商品を登録するには？")}><BookOpen size={20}/>商品を登録するには？</button><button disabled={!usable||busy} onClick={()=>setDraft("値札を作りたい")}>値札を作りたい</button></>}
      </div>:<strong><span className="star">✦</span>「ぽす」AIチャット</strong>}
      {turns.map(t=>{const a=articleFor(t.article);return <div key={t.id} data-turn-id={t.id}><p className="mine">{t.q}</p>
      {a?<div className="reply" style={{whiteSpace:"pre-line"}}><b>{a.title}</b>{"\n"+a.purpose+"\n\n"+a.steps.map((step,i)=>(i+1)+". "+step).join("\n")+"\n\n"+a.notice}<a href={"/manual#article="+encodeURIComponent(a.id)} target={onClose?"_blank":undefined} rel={onClose?"noopener noreferrer":undefined}>操作マニュアルを見る →</a></div>:
      t.choices?<div className="reply">もしかして、次の操作についてですか？<div className="local-ruri-choices">{t.choices.map(id=><button key={id} type="button" disabled={busy} onClick={()=>void choose(t,id)}>{articleFor(id)?.title}</button>)}</div></div>:
      t.unavailable?<div className="reply">{unsupported}</div>:t.error?<div className="reply help-failed"><p role="alert">検索できませんでした。モデルや端末の状態をご確認ください。</p><button disabled={busy} onClick={()=>setDraft(t.q)}>質問を入力欄に戻す</button></div>:
      <div className="reply help-typing" role="status" aria-label="オフラインAIが処理中"><span/><span/><span/></div>}</div>})}
    </div>
    <footer>{away&&turns.length>0&&<button className="jump-latest" aria-label="最新の返信へ" onClick={bottom}><ArrowDown size={19}/></button>}
      {drawer&&scope&&<HistoryDrawer model="local" switchModel={m=>onModel(m,true)} shop="オフラインAI" current={thread?.id} load={load} select={select} modify={modify} close={()=>setDrawer(false)}/>}
      {ready?<form onSubmit={e=>{e.preventDefault();void ask();}}><small>質問は外部AIに送信しません。<span className="chat-privacy-detail">履歴は端末内だけに保存します。</span>操作案内のみ対応。</small>
        <div className="help-composer"><textarea ref={input} rows={1} aria-label="質問" value={draft} disabled={!usable||busy} placeholder="使い方を質問" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&!e.shiftKey&&(!document.documentElement.hasAttribute("data-pos-touch-focus")||e.ctrlKey||e.metaKey)){e.preventDefault();void ask();}}}/><div className="help-composer-actions"><button type="submit" aria-label="送信" disabled={!usable||busy||!draft.trim()||Array.from(draft).length>LIMIT}><Send size={20}/></button></div></div>
        <small><span style={{float:"left"}}>質問回数制限なし</span>{Array.from(draft).length}/100</small></form>:<p>モデルの準備後、オフラインでも利用できます。</p>}
      {ready&&<div className="local-ruri-footer-actions"><button type="button" disabled={busy} onClick={()=>void remove()}><Trash2 size={13}/>モデルを削除</button><a href="/ruri-license.txt" target="_blank" rel="noopener noreferrer">ライセンス</a></div>}
    </footer>
  </div>;
}
