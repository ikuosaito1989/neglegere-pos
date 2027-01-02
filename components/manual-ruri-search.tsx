"use client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Search, Sparkles, Download, Trash2, ChevronRight } from "lucide-react";
import { RURI_MAX_LENGTH, RURI_READY, RURI_REVISION, removeRuri, ruriReady, ruriAssetsCached } from "../lib/manual-ruri-model";
import {SearchFocusHeader,useSearchFocus} from "./search-focus";
import { LoadingCancelButton } from "./loading-cancel-button";
import guide from "../public/manual-content/ja.json";
type Reply = { id: number; kind: "ready" | "error" | "result" | "progress"; file?: string; results?: string[] };

export function ManualRuriSearch({ onArticle, articleHref }: { onArticle: (e: MouseEvent<HTMLAnchorElement>, id: string) => void; articleHref:(id:string)=>string }) {
  const {attach,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus();
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [status, setStatus] = useState("");
  const [downloading,setDownloading]=useState(false);
  const downloadAttempt=useRef<{cancelled:boolean}|null>(null);
  const [query, setQuery] = useState(""), [results, setResults] = useState<string[] | null>(null);
  const [submitted,setSubmitted]=useState(""),[ime,setIme]=useState(false);
  const composing=useRef(false);
  const resultIsCurrent=submitted===query.trim()&&!ime;
  const worker = useRef<Worker | null>(null), loaded = useRef(false), sequence = useRef(0);
  const pending = useRef<{ reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  function stop() {
    worker.current?.terminate();
    worker.current = null; loaded.current = false;
    if (pending.current) { clearTimeout(pending.current.timer); pending.current.reject(Error("closed")); pending.current = null; }
  }
  useEffect(() => {
    let active = true;
    void ruriReady().then((ok) => { if (active) setReady(ok); }).catch(() => undefined);
    return () => { active = false; sequence.current++; downloadAttempt.current=null; stop(); };
  }, []);
  function request(command: object, progress?: (file: string) => void) {
    if (!worker.current) worker.current = new Worker("/manual-ruri-worker.js", { type: "module", name: "pos-manual-ruri" });
    const w = worker.current, id = ++sequence.current;
    return new Promise<Reply>((resolve, reject) => {
      const finish = () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null; };
      const timer = setTimeout(() => { finish(); reject(Error("timeout")); stop(); }, 120000);
      pending.current = { reject, timer };
      w.onmessage = (event: MessageEvent<Reply>) => {
        const m = event.data;
        if (worker.current!==w || m.id !== id) return;
        if (m.kind === "progress") { progress?.(m.file || ""); return; }
        finish();
        if (m.kind === "error") reject(Error("worker")); else resolve(m);
      };
      w.onerror = () => { if(worker.current!==w)return;finish(); reject(Error("worker")); stop(); };
      w.postMessage({ id, ...command });
    });
  }
  async function download() {
    if (busy || downloadAttempt.current) return;
    if (!navigator.onLine) { setStatus("初回ダウンロードには通信が必要です。"); return; }
    setBusy(true);setDownloading(true);setStatus("検索を使う準備をしています…"); stop();
    const attempt={cancelled:false};downloadAttempt.current=attempt;
    const owns=()=>downloadAttempt.current===attempt;
    const current=()=>owns()&&!attempt.cancelled;
    try {
      await removeRuri();if(!current())return;
      const progress = new Set<string>();
      await request({ operation: "load", download: true }, (file) => {
        if(current()){progress.add(file); setStatus("使う準備をしています… " + progress.size + " / 4");}
      });
      if(!current())return;
      const cached=await ruriAssetsCached();if(!current())return;if(!cached)throw Error("cache");
      localStorage.setItem(RURI_READY,RURI_REVISION);
      loaded.current = true; setReady(true); setStatus("ダウンロード完了");
    } catch {
      if(owns()&&!attempt.cancelled){stop();setReady(false);setStatus("検索の準備ができませんでした。通信と空き容量、端末の対応状況を確認してください。");}
    } finally {
      if(owns()){
        downloadAttempt.current=null;
        if(attempt.cancelled){stop();setReady(false);setStatus("ダウンロードを中止しました。もう一度準備できます。");}
        setBusy(false);setDownloading(false);
      }
    }
  }
  function cancelDownload(){
    const attempt=downloadAttempt.current;if(!attempt||attempt.cancelled)return;
    attempt.cancelled=true;setDownloading(false);setStatus("ダウンロードを中止しています…");stop();
  }
  async function search() {
    const q = query.trim();
    if (busy || composing.current || !ready || !q || Array.from(q).length > RURI_MAX_LENGTH) return;
    setSubmitted(q);setBusy(true); setResults(null); setStatus("マニュアルを検索中…");
    try {
      if (!loaded.current) {
        await request({ operation: "load", download: false });
        loaded.current = true;
      }
      const r = await request({ operation: "search", query: q });
      setResults(r.results || []); setStatus("");
    } catch {
      stop(); setStatus("検索できませんでした。再試行するか、通常のマニュアル検索をご利用ください。");
      if (!await ruriReady().catch(() => false)) setReady(false);
    } finally { setBusy(false); }
  }
  async function remove() {
    if (busy) return;
    stop(); await removeRuri().catch(() => undefined); setReady(false); setResults(null); setStatus("オフライン検索用のデータを削除しました。");
  }
  return <section ref={attach} className="guide-ruri search-focus-surface" aria-label="オフラインAI検索" data-search-focus={searchAttribute}>
    <SearchFocusHeader title="普段の言葉で探す" finish={finishSearch}/>
    <div className="guide-ruri-title search-focus-hide"><Sparkles size={20}/><strong>オフラインAI検索</strong><small>β版</small></div>
    <p className="search-focus-hide">言い換えや普段の話し言葉から、操作マニュアルを探します。質問を外部に送信しません。操作案内専用です。店舗の売上金額や在庫数などには回答できません。</p>
    {!ready ? <button type="button" className="guide-ruri-primary" disabled={busy} onClick={() => void download()}><Download size={17}/>普段の言葉で探せるようにする（約60MB）</button> :
      <form onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <label className="guide-search"><Search size={18}/><input type="search" aria-label="オフラインAIへの質問" maxLength={RURI_MAX_LENGTH} value={query} onFocus={focusSearch} onBlur={blurSearch} onCompositionStart={()=>{composing.current=true;setIme(true);}} onCompositionEnd={()=>{composing.current=false;setIme(false);}} onChange={e=>setQuery(e.target.value)} placeholder="例：売り物の登録方法を知りたい"/></label>
        <button type="submit" className="guide-ruri-primary" disabled={busy || ime || !query.trim()}>普段の言葉で探す</button>
      </form>}
    <div className="search-focus-results">
    {status && <div className="loading-status-row"><p className="guide-ruri-status" role="status">{status}</p>{downloading&&<LoadingCancelButton label="ダウンロードを中止" onCancel={cancelDownload}/>}</div>}
    {resultIsCurrent&&results?.length===0 && <p role="status">オフラインAIではこの質問に回答できません。操作方法について、別の言い方で検索してみてください。</p>}
    {resultIsCurrent&&!!results?.length && <><h2>操作方法の候補</h2><div className="guide-list">{results.map(id => {
      const a = guide.articles.find(x => x.id === id);
      return a ? <a key={id} className="guide-row" onClick={(e)=>{finishSearch();onArticle(e,id);}} href={articleHref(id)}><span><strong>{a.title}</strong><small>{a.purpose}</small></span><ChevronRight/></a> : null;
    })}</div></>}
    </div>
    {ready && <button type="button" className="guide-ruri-remove search-focus-hide" disabled={busy} onClick={() => void remove()}><Trash2 size={15}/>検索用データを削除</button>}
    <small className="search-focus-hide">準備ができると通信なしで検索できます。<a href="/ruri-license.txt" target="_blank" rel="noopener noreferrer">使用技術・ライセンス</a></small>
  </section>;
}
