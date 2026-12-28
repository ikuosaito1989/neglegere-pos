"use client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Search, Sparkles, Download, Trash2, ChevronRight } from "lucide-react";
import { RURI_MAX_LENGTH, RURI_READY, RURI_REVISION, removeRuri, ruriReady } from "../lib/manual-ruri-model";
import guide from "../public/manual-content/ja.json";
type Reply = { id: number; kind: "ready" | "error" | "result" | "progress"; file?: string; results?: string[] };

export function ManualRuriSearch({ onArticle }: { onArticle: (e: MouseEvent<HTMLAnchorElement>, id: string) => void }) {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [status, setStatus] = useState("");
  const [query, setQuery] = useState(""), [results, setResults] = useState<string[] | null>(null);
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
    return () => { active = false; sequence.current++; stop(); };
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
        if (m.id !== id) return;
        if (m.kind === "progress") { progress?.(m.file || ""); return; }
        finish();
        if (m.kind === "error") reject(Error("worker")); else resolve(m);
      };
      w.onerror = () => { finish(); reject(Error("worker")); stop(); };
      w.postMessage({ id, ...command });
    });
  }
  async function download() {
    if (busy) return;
    if (!navigator.onLine) { setStatus("初回ダウンロードには通信が必要です。"); return; }
    setBusy(true); setStatus("モデルを準備しています…"); stop();
    try {
      await removeRuri();
      const progress = new Set<string>();
      await request({ operation: "load", download: true }, (file) => {
        progress.add(file); setStatus("モデルを準備中… " + progress.size + " / 4");
      });
      localStorage.setItem(RURI_READY, RURI_REVISION);
      if (!await ruriReady()) throw Error("cache");
      loaded.current = true; setReady(true); setStatus("ダウンロード完了");
    } catch {
      stop(); setReady(false); setStatus("モデルを準備できませんでした。通信・空き容量・端末の対応状況を確認してください。");
    } finally { setBusy(false); }
  }
  async function search() {
    const q = query.trim();
    if (busy || !ready || !q || Array.from(q).length > RURI_MAX_LENGTH) return;
    setBusy(true); setResults(null); setStatus("マニュアルを検索中…");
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
    stop(); await removeRuri().catch(() => undefined); setReady(false); setResults(null); setStatus("モデルを削除しました。");
  }
  return <section className="guide-ruri" aria-label="端末内AI検索">
    <div className="guide-ruri-title"><Sparkles size={20}/><strong>端末内AI検索</strong><small>β版</small></div>
    <p>言い換えや普段の話し言葉から、操作マニュアルを探します。質問を外部に送信しません。売上・在庫などの実データはAIヘルプで確認してください。</p>
    {!ready ? <button type="button" className="guide-ruri-primary" disabled={busy} onClick={() => void download()}><Download size={17}/>モデルをダウンロード（約60MB）</button> :
      <form onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <label className="guide-search"><Search size={18}/><input type="search" aria-label="端末内AIへの質問" maxLength={RURI_MAX_LENGTH} value={query} onChange={e=>setQuery(e.target.value)} placeholder="例：売り物の登録方法を知りたい"/></label>
        <button type="submit" className="guide-ruri-primary" disabled={busy || !query.trim()}>意味で検索</button>
      </form>}
    {status && <p className="guide-ruri-status" role="status">{status}</p>}
    {results?.length===0 && <p role="status">該当する操作方法を特定できませんでした。別の言い方で検索するか、売上・在庫などの実データは<a href="/help">AIヘルプ</a>をご利用ください。</p>}
    {!!results?.length && <><h2>操作方法の候補</h2><div className="guide-list">{results.map(id => {
      const a = guide.articles.find(x => x.id === id);
      return a ? <a key={id} className="guide-row" onClick={(e)=>onArticle(e,id)} href={"/manual#article="+encodeURIComponent(id)}><span><strong>{a.title}</strong><small>{a.purpose}</small></span><ChevronRight/></a> : null;
    })}</div></>}
    {ready && <button type="button" className="guide-ruri-remove" disabled={busy} onClick={() => void remove()}><Trash2 size={15}/>モデルを削除</button>}
    <small>モデルの準備後はオフラインで検索可能。<a href="/ruri-license.txt" target="_blank" rel="noopener noreferrer">ライセンス</a></small>
  </section>;
}
