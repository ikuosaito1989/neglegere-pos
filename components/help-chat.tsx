"use client";
import type { Lookup } from "../lib/store-questions";
import { HelpDetail } from "./help-detail";
import {routeQuestion, useInsights, type DetailLink} from "./insight-panel"
import { remoteId } from "../lib/shared";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Send, BookOpen } from "lucide-react";
import manual from "../public/manual-content/ja.json";
import "../app/help/help.css";
const endpoint = "https://neglegere.com/api/pos/help";
const login = "https://neglegere.com/login?callbackUrl=%2Fapi%2Fpos%2Fhelp";
const offline = "オフラインです。接続後にもう一度お試しください。";
type Message = {
  id: string;
  q: string;
  private?: boolean;
  lookup?: Lookup;
  links?: DetailLink[];
  answer?: string;
  article?: string;
  error?: string;
};
// A stable ref runs once when the answer replaces the typing indicator.
function popReply(node: HTMLDivElement | null) {
  if (!node || document.hidden || !node.closest("[data-active]") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stop = () => {
    node.classList.remove("reply-enter");
    node.removeEventListener("animationend", stop);
    node.removeEventListener("animationcancel", stop);
  };
  node.addEventListener("animationend", stop);
  node.addEventListener("animationcancel", stop);
  node.classList.add("reply-enter");
  return stop;
}

async function request(body: object) {
  const headers: Record<string,string> = { "Content-Type": "application/json" };
  const selected = localStorage.getItem("pos.remote") || null;
  if (selected !== (remoteId || null)) throw Error();
  const token = localStorage.getItem("pos.session");
  if (remoteId) {
    if (!token) throw Error();
    headers["X-Pos-Store"] = remoteId;
    headers["X-Pos-Session"] = token;
  }
  const result = await fetch(endpoint, {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(23000),
    redirect: "error",
  });
  if ((localStorage.getItem("pos.remote") || null) !== selected ||
      localStorage.getItem("pos.session") !== token) throw Error();
  return result;
}
async function version() {
  const bytes = new TextEncoder().encode(JSON.stringify(manual));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
export default function HelpChat({ active = true, onClose }: { active?: boolean; onClose?: () => void }) {

  const [balance, setBalance] = useState("");
  const refreshBalance = useRef<(() => void) | null>(null);
  const [retry, setRetry] = useState(0);
  const [messages, set] = useState<Message[]>([]),
    [draft, edit] = useState(""),
    [busy, send] = useState(false),
    [status, auth] = useState("checking");
  const input = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null),
    chat = useRef<HTMLDivElement>(null),
    lock = useRef(false);
  const [detail,showDetail]=useState<DetailLink>();
  const clearPrivate = useCallback(() => {
    showDetail(undefined);
    set(prev => prev.filter(m => !m.private));
    edit("");
  }, []);
  const insights = useInsights(active && status === "ready", clearPrivate);
  const length = Array.from(draft).length;
  useEffect(() => {
    if (!active) return;
    let generation = 0;
    async function check() {
      const current = ++generation;
      try {
        const r = await request({ check: true });
        const data = r.ok ? await r.json() : null;
        if (current !== generation) return;
        setBalance(Number.isSafeInteger(data?.remaining) && Number.isSafeInteger(data?.limit)
          ? "本日残り" + data.remaining + "問 / " + data.limit + "問" : "");
        auth(r.ok ? "ready" : r.status === 401 ? "login" : r.status === 403 ? "reconnect" : "failed");
      } catch {
        if (current === generation)
          auth(navigator.onLine ? "failed" : "offline");
      }
    }
    refreshBalance.current = check;
    function storage(e: StorageEvent) {
      if (!e.key || ["pos.remote","pos.session"].includes(e.key)) {
        setBalance("");
        void check();
      }
    }
    window.addEventListener("storage", storage);
    function disconnected() {
      generation++;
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
        const list = log.current;
        const atBottom =
          list && list.scrollHeight - list.clientHeight - list.scrollTop < 40;
        el.style.setProperty("--help-height", height + "px");
        el.style.setProperty("--help-top", top + "px");
        el.toggleAttribute("data-compact", height < 460);
        if (atBottom && list) list.scrollTop = list.scrollHeight;
      });
    }
    resize();
    if (navigator.onLine) void check();
    else disconnected();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", resize, { passive: true });
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("offline", disconnected);
    return () => {
      generation++;
      refreshBalance.current = null;
      window.removeEventListener("storage", storage);
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", disconnected);
    };
  }, [active, retry]);
  useEffect(() => {
    if (active && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, busy, active]);
  async function ask() {
    if (lock.current || !draft.trim() || length > 100 || status !== "ready")
      return;
    lock.current = true;
    send(true);
    const q = draft.trim();
    const id = crypto.randomUUID();
    const query = routeQuestion(q, messages.at(-1)?.lookup);
    const context = messages.filter(m => !m.private)
      .reverse()
      .find((message) => message.answer)?.article;
    const recentQuestions = messages
      .filter((message) => !message.private && message.answer && message.article)
      .slice(-3)
      .map((message) => message.q);
    edit("");
    set((prev) => [...prev, { id, q, private: Boolean(query) }]);
    function finish(result: Pick<Message, "links" | "lookup" | "answer" | "article" | "error">) {
      set((prev) =>
        prev.map((message) =>
          message.id === id ? { ...message, ...result } : message,
        ),
      );
    }
    try {
      if (query) {
        try {
          const links: DetailLink[]=[];
          const answer = await insights.run(query, id, links);
          finish({ answer, links, lookup: typeof query === "object" && "kind" in query ? query : undefined });
        } catch {
          set(prev => prev.flatMap(m => m.id === id
            ? [{...m, error: "接続・同期とログイン、店舗権限を確認してください。"}]
            : m.private ? [] : [m]));
        }
        return;
      }
      const r = await request({
        question: q,
        id,
        version: await version(),
        ...(context ? { context } : {}),
        ...(recentQuestions.length ? { history: recentQuestions } : {}),
      });
      if (r.status === 401) {
        auth("login");
        finish({ error: "ログインしてから、もう一度お試しください。" });
        return;
      }
      const data = await r.json();
      if (!r.ok) {
        finish({
          error:
            typeof data.error === "string"
              ? data.error
              : "送信できませんでした",
        });
        return;
      }
      if (typeof data.answer !== "string" || !data.answer.trim()) throw Error();
      finish({
        answer: data.answer,
        article: typeof data.article === "string" ? data.article : undefined,
      });
    } catch {
      finish({
        error: navigator.onLine
          ? "応答を確認できません。時間をおいてお試しください。"
          : offline,
      });
    } finally {
      refreshBalance.current?.();
      window.dispatchEvent(new Event("pos:help-usage-changed"));
      send(false);
      lock.current = false;
    }
  }
  return (
    <div className="help-chat" ref={chat} data-active={active ? "" : undefined}>
      <header>
        {onClose ? <button className="help-back" type="button" aria-label="「ぽす」へ戻る" onClick={onClose}><ArrowLeft /></button> : <Link
          href="/"
          aria-label="「ぽす」へ戻る"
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
        </Link>}
        <b>AIヘルプ</b>
        <a href="/manual" target={onClose ? "_blank" : undefined} rel={onClose ? "noopener noreferrer" : undefined}>
          <BookOpen size={17} />
          操作マニュアル
        </a>
      </header>
      <div ref={log} role="log" className="conversation">
        <strong>
          <span className="star" aria-hidden="true">
            ✦
          </span>
          「ぽす」AIヘルプ
        </strong>
        <div className="reply">
          こんにちは。「ぽす」の使い方や、この店舗の売上・在庫を質問できます。
          <br />
          {remoteId ? "質問枠は管理者と全店舗のスタッフで共有します。" : "共有店舗がなくても操作方法を質問できます。"}日本時間の午前0時にリセットされます。
        </div>
        {!messages.length && (
          <div className="examples">
            <small>よくある質問</small>
            {[
              "商品を登録するには？",
              "今日の売上は？",
              "返品の方法は？",
              "在庫5個以下",
              "レジ締めの手順は？",
            ].map((q) => (
              <button
                key={q}
                disabled={busy || status !== "ready"}
                onClick={() => {
                  edit(q);
                  input.current?.focus({ preventScroll: true });
                }}
              >
                {q}
              </button>
            ))}
          </div>
        )}
        {messages.map(({ id, q, answer, article, error, links }) => (
          <div key={id}>
            <p className="mine">{q}</p>
            {answer !== undefined ? (
              <div key="answer" ref={popReply} className="reply" style={{whiteSpace:"pre-line"}}>
                {answer}
                {links?.map((link,index)=>(
                  <button key={index} type="button" className="help-detail-link"
                    disabled={busy || status!=="ready"} onClick={()=>showDetail(link)}>
                    <span>{link.target.label}</span>
                    <b>{link.target.kind==="product"?"商品詳細":link.target.refundId?"返品明細":"取引明細"}を見る →</b>
                  </button>
                ))}
                {article && (
                  <a href={"/manual#article=" + encodeURIComponent(article)} target={onClose ? "_blank" : undefined} rel={onClose ? "noopener noreferrer" : undefined}>
                    関連するマニュアル →
                  </a>
                )}
              </div>
            ) : error ? (
              <div className="reply help-failed">
                <p role="alert">{error}</p>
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
        {status === "ready" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <small>
              個人情報や取引内容は入力しないでください。操作の質問と履歴は必要に応じてOpenAIに送信されます。店舗集計は端末内で行います。{" "}<a href="https://neglegere.com/privacy#pos" target="_blank" rel="noopener noreferrer">送信内容の詳細</a>
            </small>
            <div>
              <textarea
                ref={input}
                rows={2}
                aria-label="質問"
                value={draft}
                placeholder="使い方・売上・在庫を質問"
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    !e.shiftKey
                  ) {
                    e.preventDefault();
                    void ask();
                  }
                }}
              />
              <button
                aria-label="送信"
                disabled={busy || !draft.trim() || length > 100}
              >
                <Send size={20} />
              </button>
            </div>
            <small aria-live="polite">
              {balance && <span style={{float:"left"}}>{balance}</span>}
              {length > 100 ? "100文字以内にしてください　" : ""}
              {length}/100
            </small>
          </form>
        ) : status === "login" ? (
          <>
            <p>メール確認済みの Neglegere アカウントが必要です。</p>
            <a href={login} target={onClose ? "_blank" : undefined} rel={onClose ? "noopener noreferrer" : undefined}>Google でログイン →</a>
          </>
        ) : status === "checking" ? (
          "ログイン状態を確認しています…"
        ) : (
          <>
            {status === "offline" ? offline : status === "reconnect" ? "共有店舗に再接続してください。" : "現在利用できません。"}{" "}
            <button onClick={() => { auth("checking"); setRetry((n) => n + 1); }}>再読み込み</button>
          </>
        )}
      </footer>
      {detail && active && status==="ready" && <HelpDetail link={detail} read={insights.detail} close={()=>showDetail(undefined)} />}
    </div>
  );
}
