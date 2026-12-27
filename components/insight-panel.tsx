import { useEffect, useState, useRef } from "react";
import {
  identity,
  permission,
  prompts,
  parseInsight,
  readInsight,
} from "../lib/insights";
import { useShared, remoteId } from "../lib/shared";

export function InsightPanel({ close }: { close: () => void }) {
  const [nonce] = useState(() => crypto.randomUUID());
  const active = useShared((s) => s.active);
  const [draft, edit] = useState(""),
    [answer, set] = useState(""),
    [busy, send] = useState(false);
  const [scope, allow] = useState(""),
    [code, pair] = useState(""),
    [failed, fail] = useState(false);
  const live = useRef(false),
    lock = useRef(false),
    log = useRef<HTMLDivElement>(null);
  const exit = useRef(close);
  useEffect(() => {
    let stopped = false,
      checking = false,
      previous = "";
    live.current = true;
    const stop = () => {
      stopped = true;
      live.current = false;
      exit.current();
    };
    const unsubscribe = useShared.subscribe((s) => {
      if (
        s.active?.id !== active?.id ||
        s.active?.role !== active?.role ||
        s.offline ||
        s.error ||
        s.pendingCount ||
        !s.account
      )
        stop();
    });
    async function check() {
      if (!live.current || stopped || checking || !remoteId) return;
      checking = true;
      try {
        const r = await permission(nonce, { insight: "check" });
        if (stopped || !live.current) return;
        if (previous && previous !== r.scope) return stop();
        if (r.code) pair(r.code);
        else {
          previous = r.scope;
          allow(r.scope);
          pair("");
        }
      } catch {
        if (!stopped) {
          if (previous) stop();
          else {
            stopped = true;
            fail(true);
          }
        }
      } finally {
        checking = false;
      }
    }
    void check();
    const timer = setInterval(check, 10000);
    const storage = (e: StorageEvent) => {
      if (!e.key || ["pos.remote", "pos.session"].includes(e.key)) stop();
    };
    window.addEventListener("storage", storage);
    window.addEventListener("pagehide", stop);
    window.addEventListener("offline", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      stopped = true;
      live.current = false;
      clearInterval(timer);
      unsubscribe();
      window.removeEventListener("storage", storage);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("offline", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [nonce, active?.id, active?.role]);
  async function ask(q: string) {
    if (!live.current || lock.current || !scope) return;
    log.current?.scrollTo(0, 0);
    const parsed = parseInsight(q);
    if (!parsed || (parsed[2] === "レジ締め" && active?.role !== "owner"))
      return set("下の例から質問を選んでください。");
    lock.current = true;
    send(true);
    set("");
    edit("");
    try {
      const before = await permission(nonce, {
        insight: "ask",
        id: crypto.randomUUID(),
      });
      if (!live.current || before.scope !== scope) throw Error();
      const result = await readInsight(parsed, before.version);
      if (!live.current) return;
      const after = await permission(nonce, { insight: "check" });
      if (
        !live.current ||
        after.scope !== scope ||
        after.version !== before.version ||
        identity().role !== after.role
      )
        throw Error();
      set(
        q +
          "\n" +
          Array.from(result).slice(0, 300).join("") +
          (Array.from(result).length > 300 ? "…" : ""),
      );
    } catch (e) {
      if (live.current) {
        if (e instanceof Error && e.message === "limit")
          set("利用上限です。時間をおいてください。");
        else {
          live.current = false;
          allow("");
          fail(true);
        }
      }
    } finally {
      lock.current = false;
      send(false);
    }
  }
  return (
    <>
      <div className="conversation" ref={log}>
        <button onClick={close}>← 操作ヘルプに戻る</button>
        <h2>店舗分析</h2>
        {!remoteId ? (
          "端末だけの店舗は本人確認ができないため対象外です。"
        ) : failed ? (
          "接続・同期とログイン、店舗権限を確認して開き直してください。"
        ) : code ? (
          <p>
            管理者にこの画面を見せてください。スタッフの権限編集から10分間の許可を受けられます。
            <br />
            <strong>{code}</strong>
            <br />
            このままお待ちください。
          </p>
        ) : !scope ? (
          "店舗権限を確認中…"
        ) : (
          <>
            <strong>{active?.name}</strong>
            <p
              role="status"
              className="reply"
              style={{ whiteSpace: "pre-line" }}
            >
              {busy
                ? "集計中…"
                : answer ||
                  "この店舗の同期済みデータを端末内で集計します。質問・結果はOpenAIに送信しません。"}
            </p>
            <div className="examples">
              {prompts
                .filter((p) => p !== "レジ締め" || active?.role === "owner")
                .map((p) => (
                  <button disabled={busy} key={p} onClick={() => void ask(p)}>
                    {p}
                  </button>
                ))}
            </div>
          </>
        )}
      </div>
      {scope && (
        <footer>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(draft);
            }}
          >
            <small>店舗分析専用・操作ヘルプと回数を共有</small>
            <div>
              <textarea
                aria-label="店舗分析の質問"
                value={draft}
                onChange={(e) =>
                  edit(Array.from(e.target.value).slice(0, 100).join(""))
                }
                placeholder="例　在庫3個以下"
              />
              <button disabled={busy || !draft.trim()}>集計</button>
            </div>
            <small>{Array.from(draft).length}/100</small>
          </form>
        </footer>
      )}
    </>
  );
}
