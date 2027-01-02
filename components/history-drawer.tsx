import {slideDetailDialog} from "../lib/detail-transition";
import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {SkeletonRows} from "./skeleton";
import {useUnsavedGuard} from "./unsaved-guard";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {SearchFocusHeader,useSearchFocus} from "./search-focus";
import type { ChatModel } from "./ai-chat-model";
import {
  BookOpen,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  Store,
  X,
  Trash2,
  Pencil,
} from "lucide-react";

export type Thread = {
  id: string;
  revision: number;
  updated: string;
  title: string;
};
export type Page = { threads: Thread[]; more: boolean; locked: boolean };
function group(iso: string) {
  const day = (time: number) => Math.floor((time + 9 * 3600000) / 86400000);
  const diff = day(Date.now()) - day(Date.parse(iso));
  return diff === 0
    ? "今日"
    : diff === 1
      ? "昨日"
      : diff < 7
        ? "過去7日間"
        : new Date(iso).toLocaleDateString("ja-JP", {
            timeZone: "Asia/Tokyo",
            year: "numeric",
            month: "long",
          });
}
export function HistoryDrawer({
  shop,
  model,switchModel,canCreate=true,
  current,
  load,
  select,
  modify,
  close,
}: {
  shop: string;
  model?:ChatModel;
  switchModel?:(model:ChatModel)=>void;
  canCreate?:boolean;
  current?: string;
  load: (search: string, offset: number,signal?:AbortSignal) => Promise<Page>;
  select: (id?: string) => Promise<void>;
  modify: (t: Thread, title?: string) => Promise<void>;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useSurfaceBackSwipe(true,()=>ref.current);
  const [page, setPage] = useState<Page>(),
    [query, setQuery] = useState(""),
    [menu, choose] = useState<string>(),
    [mode, action] = useState<"rename" | "delete">(),
    [title, rename] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const originalTitle=useRef("");
  const guard=useUnsavedGuard(()=>menu&&mode==="rename"&&title!==originalTitle.current?JSON.stringify([menu,title]):undefined);
  const sequence = useRef(0);
  const abort=useRef<AbortController>(undefined);
  const [loadingSearch,setLoadingSearch]=useState(false);
  const [ime,setIme]=useState(false);
  const {attach,active:searchActive,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus();
  const attachFocus=attach;
  const setDialogRef=useCallback((node:HTMLDialogElement|null)=>{ref.current=node;attachFocus(node);},[attachFocus]);
  async function list(search: string, offset = 0) {
    const n = ++sequence.current;
    abort.current?.abort();
    const request=new AbortController();
    abort.current=request;
    fail("");
    setLoadingSearch(true);
    try {
      const p = await load(search, offset,request.signal);
      if (n === sequence.current&&!request.signal.aborted)
        setPage((old) => ({
          ...p,
          threads: offset ? [...(old?.threads ?? []), ...p.threads] : p.threads,
        }));
    } catch {
      if (n === sequence.current&&!request.signal.aborted) {
        setPage(undefined);
        fail("履歴を取得できません。接続と権限を確認してください。");
      }
    } finally {
      if(n===sequence.current&&!request.signal.aborted)setLoadingSearch(false);
    }
  }
  const first = useRef(() => list(""));
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    void first.current();
    return () => {abort.current?.abort();sequence.current++;el.close();};
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function search(value:string,final=false) {
    setQuery(value);
    choose(undefined);
    sequence.current++;
    abort.current?.abort();
    clearTimeout(timer.current);
    setLoadingSearch(true);
    // Local history responds to every input; cloud typing uses a short
    // debounce and cancels prior fetches. Both prevent stale row actions.
    if(model==="local"||final)void list(value);
    else timer.current=setTimeout(()=>void list(value),130);
  }
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch {
      fail("変更を確認できません。履歴を開き直してください。");
    } finally {
      wait(false);
    }
  }
  const dismiss=()=>{const node=ref.current;if(node?.open)slideDetailDialog(node,"back",close,true);};
  return (
    <dialog
      className="thread-drawer search-focus-surface" data-search-focus={searchAttribute}
      ref={setDialogRef}
      aria-label="チャット履歴"
      onCancel={(e) => {
        if(e.target!==e.currentTarget)return;
        e.preventDefault();e.stopPropagation();
        if(searchActive){finishSearch();return;}
        if (!busy) guard(dismiss);
      }}
      onClick={(e) => {
        if (
          !busy &&
          e.target === ref.current &&
          e.clientX > ref.current!.getBoundingClientRect().right
        )
          guard(dismiss);
      }}
    >
      <SearchFocusHeader title="チャット履歴を検索" finish={finishSearch}/>
      <div className="thread-cap search-focus-hide">
        <b>チャット履歴</b>
        <button data-back="screen" aria-label="履歴を閉じる" disabled={busy} onClick={()=>guard(dismiss)}>
          <X />
        </button>
      </div>
      <button
        className="thread-create search-focus-hide"
        disabled={busy||!canCreate}
        onClick={() => guard(()=>void run(() => select()))}
      >
        <Plus size={20} />
        新しいチャット
      </button>
      {model&&switchModel&&<div className="chat-history-models search-focus-hide" aria-label="AIごとの履歴">{(["luna","local"] as const).map(m=><button key={m} type="button" aria-pressed={m===model} disabled={busy} onClick={()=>{if(m!==model)guard(()=>switchModel(m));}}>{m==="luna"?"クラウドAI":"オフラインAI"}</button>)}</div>}
      <label>
        <Search size={18} />
        <input
          type="search"
          maxLength={120}
          value={query}
          disabled={busy}
          placeholder="履歴を検索"
          aria-label="履歴を検索"
          onFocus={focusSearch} onBlur={blurSearch}
          onCompositionStart={()=>setIme(true)}
          onCompositionEnd={e=>{setIme(false);const v=e.currentTarget.value;guard(()=>search(v,true));}}
          onChange={(e) => {
            const v = e.target.value;
            guard(()=>search(v));
          }}
        />
        {query&&<button type="button" aria-label="履歴検索をクリア" onClick={()=>guard(()=>{setIme(false);search("",true);})}><X size={16}/></button>}
      </label>
      <strong className="search-focus-hide">
        <Store size={17} />
        {shop} の会話
      </strong>
      {loadingSearch&&page&&<small role="status">検索中…</small>}
      <div className="thread-results search-focus-results" inert={loadingSearch||ime} aria-busy={loadingSearch||ime||undefined}>
        {error && <p role="alert">{error}</p>}
        {!page && !error && <SkeletonRows label="履歴を読み込み中" rows={4}/>}
        {page?.locked && (
          <p>店舗分析を含む履歴には、管理者の一時許可が必要です。</p>
        )}
        {page && !page.threads.length && (
          <p>{query ? "該当する履歴はありません" : "まだ履歴はありません"}</p>
        )}
        {page?.threads.map((t, i) => (
          <div key={t.id}>
            {(!i ||
              group(page.threads[i - 1].updated) !== group(t.updated)) && (
              <h3>{group(t.updated)}</h3>
            )}
            <div className="thread-item" aria-current={current === t.id}>
              <button
                disabled={busy}
                onClick={() => guard(()=>void run(() => select(t.id)))}
              >
                <MessageCircle size={17} />
                <span>{t.title}</span>
              </button>
              <button
                aria-label={t.title + " のメニュー"}
                disabled={busy}
                onClick={() => {
                  guard(()=>{choose(menu === t.id ? undefined : t.id);
                  action(undefined);
                  originalTitle.current=t.title;
                  rename(t.title);});
                }}
              >
                <MoreHorizontal size={21} />
              </button>
            </div>
            {menu === t.id && (
              <div className="thread-actions">
                {!mode ? (
                  <>
                    <button onClick={() => action("rename")}>
                      <Pencil size={16} />
                      名前を変更
                    </button>
                    <button className="danger" onClick={() => action("delete")}>
                      <Trash2 size={16} />
                      削除
                    </button>
                  </>
                ) : (
                  <>
                    {mode === "rename" ? (
                      <input
                        aria-label="新しい名前" aria-required="true"
                        value={title}
                        onChange={(e) => rename(e.target.value)}
                      />
                    ) : (
                      <span>この会話を削除しますか？</span>
                    )}
                    {mode==="rename"&&(!title.trim()||Array.from(title.trim()).length>60)&&<small id="thread-name-reason" role="status">名前を1〜60文字で入力してください。</small>}
                    <button disabled={busy} onClick={() => guard(()=>choose(undefined))}>
                      キャンセル
                    </button>
                    <button
                      aria-describedby={mode==="rename"&&(!title.trim()||Array.from(title.trim()).length>60)?"thread-name-reason":undefined}
                      disabled={
                        busy ||
                        (mode === "rename" &&
                          (!title.trim() ||
                            Array.from(title.trim()).length > 60))
                      }
                      onClick={() =>
                        void run(async () => {
                          await modify(
                            t,
                            mode === "rename" ? title.trim() : undefined,
                          );
                          choose(undefined);
                          await list(query);
                        })
                      }
                    >
                      {mode === "rename" ? "保存" : "削除する"}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
        {page?.more && (
          <button onClick={() => void list(query, page.threads.length)}>
            さらに表示
          </button>
        )}
      </div>
      <a className="search-focus-hide" href="/manual" target="_blank" rel="noopener noreferrer">
        <BookOpen size={19} />
        操作マニュアル
      </a>
      <small className="search-focus-hide">履歴は質問した本人のみ閲覧できます</small>
    </dialog>
  );
}
