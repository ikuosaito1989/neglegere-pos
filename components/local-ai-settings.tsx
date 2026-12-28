"use client";
import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {Download,Trash2,Cpu} from "lucide-react";
import {Button} from "./button";
import {deleteLocalModel,LOCAL_AI_REQUIRED_FREE,LOCAL_AI_ESTIMATED_BYTES,LOCAL_AI_CHANGE,LocalModelClient,checkModelCache,clearReady,localReady,markReady,mode,setMode,subscribeMode,type ModelBackend} from "../lib/local-ai-model";
import {confirmAction} from "./confirmation-dialog";

export function LocalAiSettings({preview=false}:{preview?:boolean}){
 const selected=useSyncExternalStore(subscribeMode,mode,()=>"cloud" as const);
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[error,setError]=useState("");
 const worker=useRef<LocalModelClient|null>(null),sequence=useRef(0);
 useEffect(()=>{let alive=true;void checkModelCache().then(ok=>{if(alive)setReady(ok);});return()=>{alive=false;sequence.current++;worker.current?.close();};},[]);
 async function activate(){
  if(busy||preview)return;
  if(await checkModelCache()){setReady(true);setMode("local");return;}
  setError("先にモデルをダウンロードしてください。");
 }
 async function download(){
  if(busy||preview)return;
  if(!navigator.onLine){setError("初回ダウンロードには通信が必要です。");return;}
  if(!globalThis.Worker||!globalThis.caches||!navigator.storage?.estimate||!navigator.storage?.getDirectory){setError("このブラウザは端末内AIに対応していません。");return;}
  if(!await confirmAction("約250MBのモデルをダウンロードします。Wi-Fi接続をおすすめします。モデルの商用利用は年間売上1,000万米ドル未満の組織・個人に限られます（別途許諾がある場合を除く）。ライセンスを確認し、続けますか？"))return;
  const n=++sequence.current;setBusy(true);setProgress(0);setError("");
  const seen=new Map<string,number>();
  try{
   await deleteLocalModel();
   const estimate=await navigator.storage.estimate();
   if(typeof estimate.quota==="number"&&typeof estimate.usage==="number"&&estimate.quota-estimate.usage<LOCAL_AI_REQUIRED_FREE)throw Error("storage");
   clearReady();setReady(false);
   const options:ModelBackend[]=["wasm"];
   for(const backend of options){
    if(n!==sequence.current)return;
    const client=new LocalModelClient();worker.current=client;
    try{
     await client.load(backend,true,p=>{if(n!==sequence.current)return;seen.set(p.file,p.loaded);const total=[...seen.values()].reduce((a,b)=>a+b,0);setProgress(Math.min(99,Math.floor(100*total/LOCAL_AI_ESTIMATED_BYTES)));});
     if(n!==sequence.current)return;
     markReady(backend);
     if(!await checkModelCache())throw Error("storage");
     setProgress(100);setReady(true);setMode("local");return;
    }catch{clearReady();if(backend===options.at(-1))throw Error("model");}
    finally{client.close();worker.current=null;}
   }
  }catch(e){if(n===sequence.current){clearReady();setError(e instanceof Error&&e.message==="storage"?"端末の空き容量が不足しています。":"モデルを起動できませんでした。この端末のメモリ・通信状況を確認して再試行してください。");}}
  finally{if(n===sequence.current)setBusy(false);}
 }
 async function cancel(){
  sequence.current++;worker.current?.close();worker.current=null;setBusy(false);clearReady();setReady(false);setProgress(0);
  await deleteLocalModel().catch(()=>undefined);
 }
 async function remove(){
  if(!await confirmAction("ダウンロードしたAIモデルだけを削除します。店舗データやチャット履歴は削除しません。"))return;
  await deleteLocalModel();clearReady();setReady(false);setMode("cloud");window.dispatchEvent(new Event(LOCAL_AI_CHANGE));
 }
 return <section className="local-ai-settings stack"><h2 className="flex items-center gap-2"><Cpu size={22}/>AIヘルプの利用モード</h2>
  <button className="local-ai-option" type="button" aria-pressed={selected==="cloud"} disabled={busy||preview} onClick={()=>{setMode("cloud");setError("");}}>
    <span className="local-ai-radio"/><span><b>クラウドAI <small>おすすめ</small></b><small>高精度・ダウンロード不要</small></span></button>
  <button className="local-ai-option" type="button" aria-pressed={selected==="local"} disabled={busy||preview} onClick={()=>void activate()}>
    <span className="local-ai-radio"/><span><b>端末内AI <small>β版</small></b><small>オフライン対応・質問回数制限なし</small></span></button>
  {busy?<><progress max={100} value={progress} aria-label="モデルのダウンロード進捗"/><small role="status">モデルを準備中… {progress}%（初回は時間がかかります）</small><Button variant="outline" onClick={()=>void cancel()}>キャンセル</Button></>:ready?<><small>ダウンロード済み（{localReady()==="webgpu"?"GPU":"CPU / WASM"}）</small><Button variant="outline" disabled={preview} onClick={()=>void remove()}><Trash2 size={18}/>モデルを削除</Button></>:<Button variant="outline" disabled={preview} onClick={()=>void download()}><Download size={18}/>モデルをダウンロード</Button>}
  <small>初回のみ通信が必要です。モデル等は約250MB。端末によっては動作が遅い、または利用できない場合があります。複雑な質問や集計条件を特定できない場合は、クラウドAIをご利用ください。商用利用にはモデルのライセンス条件が適用されます。<br/><a href="/ai-model-license.txt" target="_blank" rel="noopener noreferrer">モデル・ライブラリのライセンス</a></small>
  {error&&<p role="alert">{error}</p>}
 </section>;
}
