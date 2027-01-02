"use client";
import { native, bearer } from "../lib/platform";
import { cloudHelpProof } from "../lib/help-auth";
import { assertSharedAvailable } from "../lib/logout-state";
import { publicErrorMessage } from "../lib/public-error";
import { useThreads, type Message } from "./use-threads";
import { HistoryDrawer } from "./history-drawer";
import { ChatModelPicker,type ModelProps } from "./ai-chat-model";
import { ChatAnswer } from "./chat-answer";
import { popQuestion, popReply, useConversationScroll } from "./chat-motion";
import { HelpDetail } from "./help-detail";
import { useInsights, type DetailLink } from "./insight-panel";
import { remoteId, useShared } from "../lib/shared";
import { protectStoreText } from "../lib/help-privacy";
import { resizeChatComposer } from "../lib/chat-composer";
import Link from "next/link";
import {ManualFigure} from "./manual-figure";
import {cloudManualFigure,manualArticle} from "../lib/manual-figures";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Send,
  BookOpen,
  ArrowDown,
  Menu,
  SquarePen,
  Store,
  Tag,
  ChartColumn,
  Package,
  ChevronRight,
} from "lucide-react";
import manual from "../public/manual-content/ja.json";
import "../app/help/help.css";
const endpoint = "https://neglegere.com/api/pos/help";
const login = "https://neglegere.com/login?callbackUrl=%2Fapi%2Fpos%2Fhelp";
const offline = "オフラインです。接続後にもう一度お試しください。";
export async function requestCloudHelp(body: object, abort?:AbortSignal) {
  assertSharedAvailable();
  const token = localStorage.getItem("pos.session");
  const proof = cloudHelpProof(token);
  if (native && !proof) return new Response(null, { status: 401 });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, application/vnd.pos.threads+json",
  };
  if (proof) headers["X-Pos-Help"] = proof;
  const selected = localStorage.getItem("pos.remote") || null;
  if (selected !== (remoteId || null)) throw Error();
  if (remoteId) {
    if (!token) throw Error();
    headers["X-Pos-Store"] = remoteId;
    headers["X-Pos-Session"] = bearer(token);
  }
  const timeout=AbortSignal.timeout(23000);
  const controller=abort?new AbortController():undefined;
  const cancel=()=>controller?.abort();
  if(abort?.aborted)cancel();
  abort?.addEventListener("abort",cancel,{once:true});
  timeout.addEventListener("abort",cancel,{once:true});
  const signal=controller?.signal??timeout;
  const result = await fetch(endpoint, {
    method: "POST",
    credentials: native ? "omit" : "include",
    headers,
    body: JSON.stringify(body),
    signal,
    redirect: "error",
  }).finally(()=>{abort?.removeEventListener("abort",cancel);timeout.removeEventListener("abort",cancel);});
  assertSharedAvailable();
  if (
    (localStorage.getItem("pos.remote") || null) !== selected ||
    localStorage.getItem("pos.session") !== token || cloudHelpProof(token) !== proof
  )
    throw Error();
  return result;
}
async function version() {
  const bytes = new TextEncoder().encode(JSON.stringify(manual));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
export default function HelpChat({
  active = true,
  onClose,onModel,openHistory,consumeHistory,startFresh=false,cloudExhausted,reportCloudQuota,
}: ModelProps & { startFresh?:boolean }) {
  const nativeOwner = useShared(s=>!!native && s.account?.owner===true);
  const [balance, setBalance] = useState("");
  const refreshBalance = useRef<(() => Promise<void>) | null>(null);
  const remainingRef=useRef<number|null>(null);
  const [retry, setRetry] = useState(0);
  const [messages, set] = useState<Message[]>([]),
    [draft, edit] = useState(""),
    [busy, send] = useState(false),
    [status, auth] = useState("checking");
  const input = useRef<HTMLTextAreaElement>(null),
    chat = useRef<HTMLDivElement>(null),
    lock = useRef(false);
  const [detail, showDetail] = useState<DetailLink>();
  const [animatedReply, setAnimatedReply] = useState<string | null>(null);
  const [animatedQuestion, setAnimatedQuestion] = useState<string | null>(null);
  const {log,away,startTurn,restoreTurns,bottom,onScroll,interrupt}=useConversationScroll(active,messages);
  const replace = useCallback((rows: Message[]) => {
    showDetail(undefined);
    setAnimatedReply(null);
    setAnimatedQuestion(null);
    restoreTurns(rows.at(-1)?.id);
    set(rows);
    edit("");
  }, [restoreTurns]);
  const invalidateRef = useRef<() => void>(() => {});
  const clearPrivate = useCallback(() => {
    invalidateRef.current();
    showDetail(undefined);
    set((prev) => prev.filter((m) => !m.private));
    edit("");
  }, []);
  const insights = useInsights(active && status === "ready", clearPrivate);
  const historyUI = useThreads(requestCloudHelp, replace, insights.bind, startFresh);
  const { connect, invalidate, display, available, loading } = historyUI;
  const conversationLoading = status === "checking" || historyUI.loading;
  const composeVisible = status === "ready" || status === "checking";
  useEffect(()=>{
    if(!openHistory||!active)return;
    if(status==="ready"&&available&&!loading){
      const frame=requestAnimationFrame(()=>{display(true);consumeHistory?.();});return()=>cancelAnimationFrame(frame);
    }else if(status!=="ready"&&status!=="checking"){const frame=requestAnimationFrame(()=>consumeHistory?.());return()=>cancelAnimationFrame(frame);}
  },[openHistory,active,status,available,loading,display,consumeHistory]);

  useEffect(() => {
    invalidateRef.current = invalidate;
  }, [invalidate]);
  const resizeComposer = useCallback(() => {
    resizeChatComposer(input.current);
  }, []);
  useLayoutEffect(() => {
    resizeComposer();
  }, [draft, composeVisible, resizeComposer]);
  const length = Array.from(draft).length;
  useEffect(() => {
    if (!active) return;
    let generation = 0;
    async function check() {
      const current = ++generation;
      try {
        const r = await requestCloudHelp({ check: true });
        const data = r.ok ? await r.json() : null;
        if (current !== generation) return;
        if (!document.hidden) void connect(r.ok ? data.viewer : undefined);
        if(Number.isSafeInteger(data?.remaining)&&data.remaining>=0){
          remainingRef.current=data.remaining;reportCloudQuota?.(data.remaining);
        }else if(r.status===401||r.status===403){
          remainingRef.current=null;reportCloudQuota?.(null);
        }
        setBalance(
          Number.isSafeInteger(data?.remaining) &&
            Number.isSafeInteger(data?.limit)
            ? "本日残り" + data.remaining + "問 / " + data.limit + "問"
            : "",
        );
        auth(
          r.ok
            ? "ready"
            : r.status === 401
              ? nativeOwner ? "reconnect" : "login"
              : r.status === 403
                ? "reconnect"
                : "failed",
        );
      } catch {
        if (current === generation) {
          invalidate();
          auth(navigator.onLine ? "failed" : "offline");
        }
      }
    }
    const hide = () => {
      generation++;
      invalidate();
      auth("checking");
    };
    const visibility = () => {
      if (document.hidden) hide();
      else void check();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", visibility);
    document.addEventListener("visibilitychange", visibility);
    refreshBalance.current = check;
    function storage(e: StorageEvent) {
      if (!e.key || ["pos.remote", "pos.session"].includes(e.key)) {
        invalidate();
        setBalance("");remainingRef.current=null;reportCloudQuota?.(null);
        void check();
      }
    }
    window.addEventListener("storage", storage);
    function disconnected() {
      generation++;
      invalidate();
      auth("offline");
    }
    // Safari/PWA moves the visual viewport when the keyboard opens. Anchor
    // the entire chat to the visible viewport, not the hidden layout viewport.
    let frame = 0;
    const viewport = window.visualViewport;
    function resize() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = chat.current;
        if (!el) return;
        const height = viewport?.height ?? innerHeight;
        const top = viewport?.offsetTop ?? 0;
        el.style.setProperty("--help-height", height + "px");
        el.style.setProperty("--help-top", top + "px");
        el.toggleAttribute("data-compact", height < 520 || innerHeight-height>140);
        resizeComposer();
      });
    }
    resize();
    if (navigator.onLine) void check();
    else disconnected();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", resize, { passive: true });
    // Recheck the cookie even if an account change happens in another tab.
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) void check();
    }, 60000);
    window.addEventListener("pos:help-login", check);
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("offline", disconnected);
    return () => {
      generation++;
      invalidate();
      auth("checking");
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", visibility);
      document.removeEventListener("visibilitychange", visibility);
      refreshBalance.current = null;
      window.removeEventListener("storage", storage);
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize);
      clearInterval(timer);
      window.removeEventListener("pos:help-login", check);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", disconnected);
    };
  }, [active, retry, connect, invalidate, resizeComposer,reportCloudQuota,nativeOwner]);
  async function ask() {
    if (
      historyUI.loading ||
      cloudExhausted || remainingRef.current===0 ||
      lock.current ||
      !draft.trim() ||
      length > 100 ||
      status !== "ready"
    )
      return;
    lock.current = true;

    send(true);
    const q = draft.trim();
    const id = crypto.randomUUID();
    startTurn(id);
    setAnimatedQuestion(id);
    setAnimatedReply(null);
    const nonce=insights.prepare();
    // Only questions written by the user are model context; never send
    // assistant answers, transaction links, product records, or store data.
    const stores=useShared.getState().account?.stores??[];
    const protectedQuestion=protectStoreText(q,stores,remoteId);
    const history=messages.filter(m=>m.answer).slice(-3).map(m=>protectStoreText(m.q,stores,remoteId)).filter(m=>!m.other).map(m=>m.text);
    const context=messages.filter(m=>!m.private&&m.answer).reverse().map(m=>manualArticle(m.article)?.id).find(Boolean);
    if (document.documentElement.hasAttribute("data-pos-touch-focus")) input.current?.blur();
    edit("");
    set(prev=>[...prev,{id,q,private:true}]);
    let saved:Promise<void>|undefined;
    function finish(result:Pick<Message,"answer"|"article"|"links"|"error"|"presentation">,privateResult:boolean,saveAllowed:boolean){
      if(saveAllowed&&result.answer){
        const save=historyUI.begin({id,q,private:privateResult});
        if(privateResult)save.start();
        saved=save.finish(result);
      }
      if(result.answer) setAnimatedReply(id);
      set(prev=>prev.map(m=>m.id===id?{...m,...result,private:privateResult}:m));
    }
    try{
      if(protectedQuestion.other){
        finish({answer:"店舗の集計は、今開いている店舗だけ確認できます。"},true,false);
        return;
      }
      const confirmationLinks:DetailLink[]=[];
      try {
        const confirmed=await insights.confirm(q,messages.at(-1),confirmationLinks,id);
        if(confirmed){
          finish({answer:confirmed.answer,links:confirmationLinks,presentation:confirmed.presentation},true,confirmed.authorized);
          return;
        }
      } catch {
        set(prev=>prev.flatMap(m=>m.id===id?[{...m,error:"通信・店舗データの保存状況・ログイン状態と使える機能を確認してください。元の質問をもう一度送ってください。"}]:m.private?[]:[m]));
        return;
      }
      const response=await requestCloudHelp({question:protectedQuestion.text,id,version:await version(),mode:"query-v3",analysisNonce:nonce,
        ...(context?{context}:{}),...(history.length?{history}:{})});
      if(response.status===401){
        auth(nativeOwner?"reconnect":"login");
        finish({error:nativeOwner?"アカウント管理でログイン状態を確認してください。":"ログインしてから、もう一度お試しください。"},true,false);
        return;
      }
      const data=await response.json();
      if(!response.ok){
        finish({error:publicErrorMessage(data.error,"送信できませんでした。もう一度お試しください。")},true,false);
        return;
      }
      if(data.analysis!==undefined){
        try{
          const links:DetailLink[]=[];
          const result=await insights.run(data.analysis,nonce,q,history,links,id);
          finish({answer:result.answer,links,presentation:result.presentation},true,result.authorized);
        }catch{
          set(prev=>prev.flatMap(m=>m.id===id?[{...m,error:"通信・店舗データの保存状況・ログイン状態と使える機能を確認してください。"}]:m.private?[]:[m]));
        }
        return;
      }
      if(typeof data.answer!=="string"||!data.answer.trim())throw Error();
      finish({answer:data.answer,article:manualArticle(data.article)?.id},false,true);
    }catch{
      finish({error:navigator.onLine?"応答を確認できません。時間をおいてお試しください。":offline},true,false);
    }finally{
      await saved;
      await refreshBalance.current?.();
      window.dispatchEvent(new Event("pos:help-usage-changed"));
      send(false);
      lock.current=false;
    }
  }
  return (
    <div className="help-chat" data-chat-model="luna" ref={chat} data-active={active ? "" : undefined}>
      <header>
        {onClose ? (
          <button
            className="help-back"
            type="button"
            data-back="screen" aria-label="「ぽす」へ戻る"
            onClick={onClose}
          >
            <ArrowLeft />
          </button>
        ) : (
          <Link
            href="/"
            data-back="screen" aria-label="「ぽす」へ戻る"
            onClick={(e) => {
              if (
                document.referrer.startsWith(location.origin + "/") &&
                history.length > 1
              ) {
                e.preventDefault();
                history.back();
              }
            }}
          >
            <ArrowLeft />
          </Link>
        )}
        <ChatModelPicker model="luna" disabled={busy||(!cloudExhausted&&Boolean(draft.trim()))} cloudExhausted={cloudExhausted} change={onModel}/>
        {(historyUI.available && status === "ready") || status === "checking" ? (
          <>
            <button
              aria-label="チャット履歴"
              disabled={busy || conversationLoading || status !== "ready"}
              onClick={() => historyUI.display(true)}
            >
              <Menu size={23} />
            </button>
            <button
              className="new-thread"
              aria-label="新しいチャット"
              disabled={busy || conversationLoading || status !== "ready" || cloudExhausted}
              onClick={historyUI.fresh}
            >
              <SquarePen size={20} />
            </button>
          </>
        ) : (
          <a
            href="/manual"
            target={onClose ? "_blank" : undefined}
            rel="noopener noreferrer"
          >
            <BookOpen size={17} />
            操作マニュアル
          </a>
        )}
      </header>
      <div className="thread-context" title={conversationLoading ? "読み込み中…" : historyUI.thread?.title ?? "新しいチャット"}>
        <Store size={15} aria-hidden="true" />
        <b>{historyUI.shop || "クラウドAI"}</b>
        <span className="chat-mode-scope">使い方・売上・在庫</span>
      </div>
      {historyUI.warning && <small role="alert">{historyUI.warning}</small>}
      <div
        ref={log}
        role="log"
        className="conversation"
        aria-busy={conversationLoading}
        onScroll={e=>onScroll(e.currentTarget)}
        onWheel={interrupt}
        onTouchStart={interrupt}
      >
        {conversationLoading ? (
          <div className="help-skeleton" role="status" aria-label="チャットを読み込み中">
            <div className="help-skeleton-bubble outgoing" aria-hidden="true"><i /></div>
            <div className="help-skeleton-bubble incoming" aria-hidden="true"><i /><i /><i /></div>
            <div className="help-skeleton-bubble outgoing short" aria-hidden="true"><i /></div>
            <div className="help-skeleton-bubble incoming short" aria-hidden="true"><i /><i /></div>
            <span>チャットを読み込み中…</span>
          </div>
        ) : messages.length ? (
          <strong>
            <span className="star" aria-hidden="true">
              ✦
            </span>
            「ぽす」AIチャット
          </strong>
        ) : (
          <div className="welcome">
            <span className="star" aria-hidden="true">
              ✦
            </span>
            <h2>今日は何をお手伝いしますか？</h2>
            <p>
              使い方も、お店のことも。
              <br />
              気軽に質問してください。
            </p>
            {(
              [
                ["値札を作りたい", "操作方法を確認", Tag],
                ["今日の売上を教えて", "店舗データを調べる", ChartColumn],
                ["在庫が少ない商品は？", "在庫状況を調べる", Package],
                ["返品の方法は？", "操作方法を確認", BookOpen],
              ] as const
            ).map(([q, hint, Icon]) => (
              <button
                key={q}
                disabled={busy || status !== "ready" || cloudExhausted}
                onClick={() => {
                  edit(q);
                  input.current?.focus({ preventScroll: true });
                }}
              >
                <Icon size={21} />
                <span>
                  <b>{q}</b>
                  <small>{hint}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
        )}
        {!conversationLoading && messages.map(({ id, q, answer, article, error, links, presentation, private: privateResult }) => (
          <div key={id} data-turn-id={id}>
            <p className="mine" ref={animatedQuestion===id ? popQuestion : undefined}>{q}</p>
            {answer !== undefined ? (
              <div
                key="answer"
                ref={animatedReply === id ? popReply : undefined}
                className="reply"
                style={{ whiteSpace: "pre-line" }}
              >
                <ChatAnswer answer={answer} presentation={presentation} privateResult={privateResult} />
                {links?.map((link, index) => (
                  <button
                    key={index}
                    type="button"
                    className="help-detail-link"
                    disabled={busy || status !== "ready"}
                    onClick={() => showDetail(link)}
                  >
                    <span>{link.target.label}</span>
                    <b>
                      {link.target.kind === "product"
                        ? "商品詳細"
                        : link.target.refundId
                          ? "返品明細"
                          : "取引明細"}
                      を見る →
                    </b>
                  </button>
                ))}
                {cloudManualFigure({answer,article,private:privateResult,links,presentation})&&<ManualFigure articleId={article} chat/>}
                {article && manualArticle(article) && (
                  <a
                    href={"/manual#article=" + encodeURIComponent(article)}
                    target={onClose ? "_blank" : undefined}
                    rel={onClose ? "noopener noreferrer" : undefined}
                  >
                    関連するマニュアル →
                  </a>
                )}
              </div>
            ) : error ? (
              <div className="reply help-failed">
                <p role="alert">{publicErrorMessage(error,"送信できませんでした。もう一度お試しください。")}</p>
                <button
                  type="button"
                  disabled={busy || Boolean(draft.trim()) || status !== "ready"}
                  onClick={() => {
                    edit(q);
                    input.current?.focus({ preventScroll: true });
                  }}
                >
                  質問を入力欄に戻す
                </button>
              </div>
            ) : (
              <div
                className="reply help-typing"
                role="status"
                aria-label="AIが回答を入力中"
              >
                <span aria-hidden="true" />
                <span aria-hidden="true" />
                <span aria-hidden="true" />
              </div>
            )}
          </div>
        ))}
      </div>
      <footer>
        {away && messages.length > 0 && !conversationLoading && (
          <button
            className="jump-latest"
            aria-label="最新の返信へ"
            onClick={() => bottom()}
          >
            <ArrowDown size={19} />
          </button>
        )}
        {historyUI.drawer && status === "ready" && (
          <HistoryDrawer
            model="luna" switchModel={m=>onModel(m,true)} canCreate={!cloudExhausted}
            shop={historyUI.shop}
            current={historyUI.thread?.id}
            load={historyUI.load}
            select={async (id) => {
              await historyUI.select(id);
            }}
            modify={historyUI.modify}
            close={() => historyUI.display(false)}
          />
        )}
        {composeVisible ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <small>
              個人情報・取引内容は入力しないでください。<span className="chat-privacy-detail">履歴はクラウドに保存。質問文と直近の質問は必要に応じてOpenAIに送信します。店舗の取引データや集計結果は送信しません。</span>{" "}
              <a
                href="https://neglegere.com/privacy#pos"
                target="_blank"
                rel="noopener noreferrer"
              >
                送信内容の詳細
              </a>
            </small>
            {cloudExhausted&&<p className="chat-quota-notice" role="status">本日のクラウドAIの質問回数に達しました。オフラインAIは引き続き利用できます。翌日0時（日本時間）以降に再確認します。</p>}
            <div className="help-composer">
              <textarea
                ref={input}
                rows={1}
                aria-label="質問"
                value={draft}
                disabled={conversationLoading || status !== "ready" || cloudExhausted}
                placeholder="使い方・売上・在庫を質問"
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    !e.shiftKey &&
                    (!document.documentElement.hasAttribute("data-pos-touch-focus") || e.ctrlKey || e.metaKey)
                  ) {
                    e.preventDefault();
                    void ask();
                  }
                }}
              />
              <div className="help-composer-actions">
              <button
                type="submit"
                aria-label="送信"
                disabled={
                  conversationLoading || status !== "ready" || cloudExhausted || busy || !draft.trim() || length > 100
                }
              >
                <Send size={20} />
              </button>
              </div>
            </div>
            <small className="chat-composer-counts">
              {balance && <span className="chat-question-quota" aria-live="polite">{balance}</span>}
              <span className="chat-character-count" data-over-limit={length>100?"":undefined}>{length}/100文字</span>
            </small>
            {length>100&&<small className="chat-character-error" role="status">100文字以内にしてください</small>}
          </form>
        ) : native && status === "login" ? (
          <>
            <button onClick={() => void native?.loginHelp().catch(() => auth("failed"))}>GoogleでクラウドAIにログイン</button>
            <small>店舗とは別に認証します。有効期限は最大1時間です。</small>
            <a href="/help" target="_blank" rel="noopener noreferrer">Web版でクラウドAIを開く →</a>
          </>
        ) : status === "login" ? (
          <>
            <p>メール確認済みの Neglegere アカウントが必要です。</p>
            <a
              href={login}
              target={onClose ? "_blank" : undefined}
              rel={onClose ? "noopener noreferrer" : undefined}
            >
              Google でログイン →
            </a>
          </>
        ) : (
          <>
            {status === "offline"
              ? offline
              : status === "reconnect"
                ? nativeOwner ? "アカウント管理でログイン状態と店舗接続を確認してください。" : "共有店舗に再接続してください。"
                : "現在利用できません。"}{" "}
            <button
              onClick={() => {
                auth("checking");
                setRetry((n) => n + 1);
              }}
            >
              再読み込み
            </button>
          </>
        )}
      </footer>
      {detail && active && status === "ready" && (
        <HelpDetail
          link={detail}
          read={insights.detail}
          close={() => showDetail(undefined)}
        />
      )}
    </div>
  );
}
