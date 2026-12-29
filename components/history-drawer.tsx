import {useUnsavedGuard} from "./unsaved-guard";
import { useLayoutEffect, useRef, useState } from "react";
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
  load: (search: string, offset: number) => Promise<Page>;
  select: (id?: string) => Promise<void>;
  modify: (t: Thread, title?: string) => Promise<void>;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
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
  async function list(search: string, offset = 0) {
    const n = ++sequence.current;
    fail("");
    if (!offset) setPage(undefined);
    try {
      const p = await load(search, offset);
      if (n === sequence.current)
        setPage((old) => ({
          ...p,
          threads: offset ? [...(old?.threads ?? []), ...p.threads] : p.threads,
        }));
    } catch {
      if (n === sequence.current)
        fail("履歴を取得できません。接続と権限を確認してください。");
    }
  }
  const first = useRef(() => list(""));
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    void first.current();
    return () => el.close();
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const composing=useRef(false);
  function search(value:string) {
    setQuery(value);
    choose(undefined);
    sequence.current++;
    clearTimeout(timer.current);
    if(!composing.current)timer.current=setTimeout(()=>void list(value),250);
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
  return (
    <dialog
      className="thread-drawer"
      ref={ref}
      aria-label="チャット履歴"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) guard(close);
      }}
      onClick={(e) => {
        if (
          !busy &&
          e.target === ref.current &&
          e.clientX > ref.current!.getBoundingClientRect().right
        )
          guard(close);
      }}
    >
      <div className="thread-cap">
        <b>チャット履歴</b>
        <button aria-label="履歴を閉じる" disabled={busy} onClick={()=>guard(close)}>
          <X />
        </button>
      </div>
      <button
        className="thread-create"
        disabled={busy||!canCreate}
        onClick={() => guard(()=>void run(() => select()))}
      >
        <Plus size={20} />
        新しいチャット
      </button>
      {model&&switchModel&&<div className="chat-history-models" aria-label="履歴のモデル">{(["luna","local"] as const).map(m=><button key={m} type="button" aria-pressed={m===model} disabled={busy} onClick={()=>{if(m!==model)guard(()=>switchModel(m));}}>{m==="luna"?"クラウドAI":"オフラインAI"}</button>)}</div>}
      <label>
        <Search size={18} />
        <input
          type="search"
          maxLength={120}
          value={query}
          disabled={busy}
          placeholder="履歴を検索"
          aria-label="履歴を検索"
          onCompositionStart={()=>{composing.current=true;sequence.current++;clearTimeout(timer.current);}}
          onCompositionEnd={e=>{composing.current=false;const v=e.currentTarget.value;guard(()=>search(v));}}
          onChange={(e) => {
            const v = e.target.value;
            guard(()=>search(v));
          }}
        />
      </label>
      <strong>
        <Store size={17} />
        {shop} の会話
      </strong>
      <div className="thread-results">
        {error && <p role="alert">{error}</p>}
        {!page && !error && <p role="status">読み込み中…</p>}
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
                        aria-label="新しい名前"
                        value={title}
                        onChange={(e) => rename(e.target.value)}
                      />
                    ) : (
                      <span>この会話を削除しますか？</span>
                    )}
                    <button disabled={busy} onClick={() => guard(()=>choose(undefined))}>
                      キャンセル
                    </button>
                    <button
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
      <a href="/manual" target="_blank" rel="noopener noreferrer">
        <BookOpen size={19} />
        操作マニュアル
      </a>
      <small>履歴は質問した本人のみ閲覧できます</small>
    </dialog>
  );
}
