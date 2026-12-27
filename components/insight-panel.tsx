import { useCallback, useEffect, useRef } from "react";
import { identity, parseInsight, permission, readInsight } from "../lib/insights";
import { remoteId, useShared } from "../lib/shared";

// Never fall back to public help for a private lookup, including failed lookups.
export function routeQuestion(q: string): RegExpExecArray | "clarify" | null {
  const text = q.normalize("NFKC").replace(/\s/g, "").replace(/[?。]+$/, "");
  if (/^(返品|レジ締め)$/.test(text)) return null;
  const parsed = parseInsight(text.replace(/売り上げ?/g, "売上")
    .replace(/(?:は|って)?(?:いくら|何円|どれくらい|教えてください|を見せて|を教えて|どのくらい)(?:ですか)?$/, "")
    .replace(/^レジの現金残高$/, "レジ締め"));
  if (parsed) return parsed;
  if (/^(?:売[り]?上げ?|在庫|決済方法|返品|レジ締め|発注)(?:の|を)?(?:確認|登録|変更|設定|管理|表示|見る|調整|修正|追加|削除|集計|チェック|入力|出力)?(?:する|するには|方法|の方法|の仕方|の手順|の見方|見方|手順|どうやる|どうする|やり方|のやり方|ってどうやんの)(?:は|ですか)?$/.test(text)) return null;
  return /売[り]?上|売れ|在庫|売筋|売り筋|ランキング|先月比|販売数|発注|現金残高|他店|全店|別の店|[0-9]+(?:円|個|件)|(?:今日|昨日|今月|先月|今週|先週|今期|本日|今の|うちの|この店|当店)|決済別|客単価|粗利|利益|いくら|何個|何件/.test(text) ? "clarify" : null;
}

type Session = { nonce: string; scope?: string };
export function useInsights(enabled: boolean, clear: () => void) {
  const session = useRef<Session | null>(null);
  const reset = useCallback(() => {
    session.current = null;
    clear();
  }, [clear]);
  useEffect(() => {
    if (!enabled) return;
    const stop = () => { if (session.current) reset(); };
    const unsubscribe = useShared.subscribe((state, old) => {
      if (state.active?.id !== old.active?.id || state.active?.role !== old.active?.role ||
          state.offline || state.error || state.pendingCount || !state.account) stop();
    });
    const storage = (e: StorageEvent) => {
      if (!e.key || ["pos.remote","pos.session"].includes(e.key)) stop();
    };
    const timer = setInterval(async () => {
      const s = session.current;
      if (!s?.scope) return;
      try {
        const grant = await permission(s.nonce, { insight: "check" });
        if (session.current === s && grant.scope !== s.scope) reset();
      } catch { if (session.current === s) reset(); }
    }, 10000);
    window.addEventListener("storage", storage);
    window.addEventListener("pagehide", stop);
    window.addEventListener("offline", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      stop();
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("offline", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [enabled, reset]);

  async function run(query: RegExpExecArray | "clarify", id: string) {
    let s: Session = session.current ?? { nonce: crypto.randomUUID() };
    session.current = s;
    if (query === "clarify") return "店舗の集計は「今日の売上」「今月の売れ筋」「在庫5個以下」のように質問してください。操作方法は「在庫の確認方法」のように聞いてください。";
    if (!remoteId) return "本人確認できる共有店舗を開いてください。端末だけの店舗は対象外です。";
    try {
      const { role } = identity();
      if (query[2] === "レジ締め" && role !== "owner") return "レジの現金残高は管理者のみ確認できます。";
      const check = await permission(s.nonce, { insight: "check" });
      if (session.current !== s || (s.scope && check.scope !== s.scope)) throw Error();
      if (check.code) return "管理者にこのコードを見せてください。スタッフの権限編集から10分間の許可を受けた後、この画面で同じ質問を送ってください。\n" + check.code;
      if (!s.scope) {
        s = {nonce: s.nonce, scope: check.scope};
        session.current = s;
      }
      const before = await permission(s.nonce, { insight: "ask", id });
      if (session.current !== s || !s.scope || before.scope !== s.scope) throw Error();
      const value = await readInsight(query, before.version);
      if (session.current !== s) throw Error();
      const after = await permission(s.nonce, { insight: "check" });
      if (session.current !== s || after.scope !== s.scope ||
          after.version !== before.version || identity().role !== after.role) throw Error();
      return Array.from(value).slice(0,300).join("") + (Array.from(value).length > 300 ? "…" : "");
    } catch (e) {
      if (e instanceof Error && e.message === "limit") return "利用上限です。時間をおいてください。";
      if (session.current === s) session.current = {nonce: crypto.randomUUID()};
      throw Error();
    }
  }
  return { run, reset };
}
