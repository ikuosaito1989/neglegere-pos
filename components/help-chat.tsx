"use client";
import { useThreads, type Message } from "./use-threads";
import { HistoryDrawer } from "./history-drawer";
import { HelpDetail } from "./help-detail";
import { routeQuestion, useInsights, type DetailLink } from "./insight-panel";
import { remoteId } from "../lib/shared";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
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
// A stable ref runs once when the answer replaces the typing indicator.
function popReply(node: HTMLDivElement | null) {
  if (
    !node ||
    document.hidden ||
    !node.closest("[data-active]") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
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
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, application/vnd.pos.threads+json",
  };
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
  if (
    (localStorage.getItem("pos.remote") || null) !== selected ||
    localStorage.getItem("pos.session") !== token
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
  onClose,
}: {
  active?: boolean;
  onClose?: () => void;
}) {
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
  const [detail, showDetail] = useState<DetailLink>();
  const pendingStart = useRef<string | null>(null);
  const replace = useCallback((rows: Message[]) => {
    showDetail(undefined);
    pendingStart.current = rows.at(-1)?.id ?? null;
    set(rows);
    edit("");
  }, []);
  const invalidateRef = useRef<() => void>(() => {});
  const clearPrivate = useCallback(() => {
    invalidateRef.current();
    showDetail(undefined);
    set((prev) => prev.filter((m) => !m.private));
    edit("");
  }, []);
  const insights = useInsights(active && status === "ready", clearPrivate);
  const historyUI = useThreads(request, replace, insights.bind);
  const { connect, invalidate } = historyUI;
  useEffect(() => {
    invalidateRef.current = invalidate;
  }, [invalidate]);
  const [away, jump] = useState(false);
  const follow = useRef(true),
    previousTop = useRef(0);
  const bottom = useCallback(() => {
    const node = log.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
      previousTop.current = node.scrollTop;
      follow.current = true;
      jump(false);
    }
  }, []);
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
        if (!document.hidden) void connect(r.ok ? data.viewer : undefined);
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
              ? "login"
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
        setBalance("");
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
        const list = log.current;
        const atBottom =
          list && list.scrollHeight - list.clientHeight - list.scrollTop < 40;
        el.style.setProperty("--help-height", height + "px");
        el.style.setProperty("--help-top", top + "px");
        el.toggleAttribute("data-compact", height < 460);
        if (atBottom && list && follow.current) {
          list.scrollTop = list.scrollHeight;
          previousTop.current = list.scrollTop;
        }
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
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", disconnected);
    };
  }, [active, retry, connect, invalidate]);
  useEffect(() => {
    const current = log.current;
    if (!active || !current) return;
    const node = current;
    if (!messages.length) {
      node.scrollTop = 0;
      previousTop.current = 0;
      follow.current = true;
      pendingStart.current = null;
      return;
    }
    let frame = 0;
    function align() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const turn = node.lastElementChild as HTMLElement | null;
        const reply = turn?.dataset.turnId === pendingStart.current
          ? turn?.querySelector<HTMLElement>(".reply:not(.help-typing)")
          : null;
        if (reply) {
          // A newly delivered answer is read from its beginning, not its last
          // transaction card. Once positioned, stop following so the user can
          // scroll naturally without a subsequent resize snapping to the tail.
          pendingStart.current = null;
          if (follow.current) {
            const replyTop = reply.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop;
            const end = Math.max(0, node.scrollHeight - node.clientHeight);
            if (replyTop < end + 8) {
              node.scrollTop = Math.max(0, replyTop - 8);
              previousTop.current = node.scrollTop;
              follow.current = false;
              jump(end - node.scrollTop > 40);
              return;
            }
          }
        }
        if (follow.current) bottom();
        else jump(node.scrollHeight - node.clientHeight - node.scrollTop > 40);
      });
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(node);
    if (node.lastElementChild) observer.observe(node.lastElementChild);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [messages, busy, active, bottom]);
  async function ask() {
    if (
      historyUI.loading ||
      lock.current ||
      !draft.trim() ||
      length > 100 ||
      status !== "ready"
    )
      return;
    follow.current = true;
    lock.current = true;
    send(true);
    const q = draft.trim();
    const id = crypto.randomUUID();
    pendingStart.current = id;
    const previousLookup=messages.at(-1)?.lookup;
    const query = routeQuestion(q, previousLookup) ??
      (messages.at(-1)?.private && /^(じゃあ|では|それなら|それで|他には|はい|そう|うん|その通り|お願い)/.test(q) ? "直前の店舗分析を確認します" : null);
    const analysisHistory=messages.filter(m=>m.private&&m.answer).slice(-3).map(m=>m.q);
    const context = messages
      .filter((m) => !m.private)
      .reverse()
      .find((message) => message.answer)?.article;
    const recentQuestions = messages
      .filter(
        (message) => !message.private && message.answer && message.article,
      )
      .slice(-3)
      .map((message) => message.q);
    edit("");
    const message = { id, q, private: Boolean(query) };
    set((prev) => [...prev, message]);
    const save = historyUI.begin(message);
    let authorized = false;
    let saved: Promise<void> | undefined;
    function finish(
      result: Pick<
        Message,
        "links" | "lookup" | "answer" | "article" | "error"
      >,
    ) {
      if (!query || authorized) saved = save.finish(result);
      set((prev) =>
        prev.map((message) =>
          message.id === id ? { ...message, ...result } : message,
        ),
      );
    }
    try {
      if (query) {
        try {
          const links: DetailLink[] = [];
          const result = await insights.run(query, id, q, analysisHistory, previousLookup, links, () => {
            authorized = true;
            save.start();
          });
          finish({ ...result, links });
        } catch {
          set((prev) =>
            prev.flatMap((m) =>
              m.id === id
                ? [
                    {
                      ...m,
                      error:
                        "接続・同期とログイン、店舗権限を確認してください。",
                    },
                  ]
                : m.private
                  ? []
                  : [m],
            ),
          );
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
      await (saved ?? save.finish());
      refreshBalance.current?.();
      window.dispatchEvent(new Event("pos:help-usage-changed"));
      send(false);
      lock.current = false;
    }
  }
  return (
    <div className="help-chat" ref={chat} data-active={active ? "" : undefined}>
      <header>
        {onClose ? (
          <button
            className="help-back"
            type="button"
            aria-label="「ぽす」へ戻る"
            onClick={onClose}
          >
            <ArrowLeft />
          </button>
        ) : (
          <Link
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
          </Link>
        )}
        <b>AIヘルプ</b>
        {historyUI.available && status === "ready" ? (
          <>
            <button
              aria-label="チャット履歴"
              disabled={busy || historyUI.loading}
              onClick={() => historyUI.display(true)}
            >
              <Menu size={23} />
            </button>
            <button
              className="new-thread"
              aria-label="新しいチャット"
              disabled={busy || historyUI.loading}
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
      {historyUI.available && (
        <div className="thread-context">
          <Store size={15} />
          <b>{historyUI.shop}</b>
          <span>{historyUI.thread?.title ?? "新しいチャット"}</span>
        </div>
      )}
      {historyUI.warning && <small role="alert">{historyUI.warning}</small>}
      <div
        ref={log}
        role="log"
        className="conversation"
        onScroll={(e) => {
          const n = e.currentTarget;
          const far = n.scrollHeight - n.clientHeight - n.scrollTop > 48;
          // A reply growing underneath the viewport also changes the distance
          // to the end. Only a real upward scroll should interrupt following.
          if (!far) follow.current = true;
          else if (n.scrollTop < previousTop.current - 1)
            follow.current = false;
          previousTop.current = n.scrollTop;
          jump(far && !follow.current);
        }}
      >
        {historyUI.loading ? (
          <p role="status">履歴を確認中…</p>
        ) : messages.length ? (
          <strong>
            <span className="star" aria-hidden="true">
              ✦
            </span>
            「ぽす」AIヘルプ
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
                disabled={busy || status !== "ready"}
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
        {messages.map(({ id, q, answer, article, error, links }) => (
          <div key={id} data-turn-id={id}>
            <p className="mine">{q}</p>
            {answer !== undefined ? (
              <div
                key="answer"
                ref={popReply}
                className="reply"
                style={{ whiteSpace: "pre-line" }}
              >
                {answer}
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
                {article && (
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
        {away && messages.length > 0 && (
          <button
            className="jump-latest"
            aria-label="最新の返信へ"
            onClick={bottom}
          >
            <ArrowDown size={19} />
          </button>
        )}
        {historyUI.drawer && status === "ready" && (
          <HistoryDrawer
            shop={historyUI.shop}
            current={historyUI.thread?.id}
            load={historyUI.load}
            select={async (id) => {
              follow.current = true;
              await historyUI.select(id);
            }}
            modify={historyUI.modify}
            close={() => historyUI.display(false)}
          />
        )}
        {status === "ready" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <small>
              個人情報・取引内容は入力しないでください。履歴はサーバーに保存。質問文と直近の質問は必要に応じてOpenAIに送信します。店舗の取引データや集計結果は送信しません。{" "}
              <a
                href="https://neglegere.com/privacy#pos"
                target="_blank"
                rel="noopener noreferrer"
              >
                送信内容の詳細
              </a>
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
                disabled={
                  historyUI.loading || busy || !draft.trim() || length > 100
                }
              >
                <Send size={20} />
              </button>
            </div>
            <small aria-live="polite">
              {balance && <span style={{ float: "left" }}>{balance}</span>}
              {length > 100 ? "100文字以内にしてください　" : ""}
              {length}/100
            </small>
          </form>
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
        ) : status === "checking" ? (
          "ログイン状態を確認しています…"
        ) : (
          <>
            {status === "offline"
              ? offline
              : status === "reconnect"
                ? "共有店舗に再接続してください。"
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
