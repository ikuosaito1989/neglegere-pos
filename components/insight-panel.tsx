import { useCallback, useEffect, useRef } from "react";
import { identity, permission, readInsight, readDetail } from "../lib/insights";
import { remoteId, useShared } from "../lib/shared";

import type { RequestKind, DetailTarget, Lookup } from "../lib/store-questions";
import { decodeAnalysisPlan } from "../lib/analysis-plan";
export { interpret as routeQuestion } from "../lib/store-questions";

export type DetailLink = {
  target: DetailTarget;
  version: number;
  scope: string;
};
type Session = { nonce: string; scope?: string };
export function useInsights(enabled: boolean, clear: () => void) {
  const session = useRef<Session | null>(null);
  const reset = useCallback(() => {
    session.current = null;
    clear();
  }, [clear]);
  useEffect(() => {
    if (!enabled) return;
    const stop = () => {
      if (session.current) reset();
    };
    const unsubscribe = useShared.subscribe((state, old) => {
      if (
        remoteId &&
        (state.active?.id !== old.active?.id ||
          state.active?.role !== old.active?.role ||
          state.offline ||
          state.error ||
          state.pendingCount ||
          !state.account)
      )
        stop();
    });
    const storage = (e: StorageEvent) => {
      if (!e.key || ["pos.remote", "pos.session"].includes(e.key)) stop();
    };
    const timer = setInterval(async () => {
      const s = session.current;
      if (!s?.scope) return;
      try {
        const grant = await permission(s.nonce, { insight: "check" });
        if (session.current === s && grant.scope !== s.scope) reset();
      } catch {
        if (session.current === s) reset();
      }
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

  async function run(
    route: NonNullable<RequestKind>,
    id: string,
    question: string,
    history: string[],
    previous: Lookup | undefined,
    links: DetailLink[],
    onAuthorized: () => void,
  ): Promise<{answer:string;lookup?:Lookup}> {
    let s: Session = session.current ?? { nonce: crypto.randomUUID() };
    session.current = s;
    // Local guards reject restricted topics; every other routed data question
    // is interpreted by Luna from its original text, not the local guess.
    if (typeof route === "string" && /今開いている店舗だけ|個人情報や内部情報は表示できません/.test(route)) return {answer:route};
    if (!remoteId)
      return {answer:"本人確認できる共有店舗を開いてください。端末だけの店舗は対象外です。"};
    try {
      const { role } = identity();
      const check = await permission(s.nonce, { insight: "check" });
      if (session.current !== s || (s.scope && check.scope !== s.scope))
        throw Error();
      if (check.code)
        return {answer:
          "管理者にこのコードを見せてください。スタッフの権限編集から10分間の許可を受けた後、この画面で同じ質問を送ってください。\n" +
          check.code
        };
      if (!s.scope) {
        s = { nonce: s.nonce, scope: check.scope };
        session.current = s;
      }
      const before = await permission(s.nonce, { insight: "ask", id, question, history });
      if (session.current !== s || !s.scope || before.scope !== s.scope)
        throw Error();
      onAuthorized();
      const query=decodeAnalysisPlan(before.plan,question,history,previous);
      if(typeof query==="string") return {answer:query};
      if(Array.isArray(query)&&query[2]==="レジ締め"&&role!=="owner")
        return {answer:"レジの現金残高は管理者のみ確認できます。"};
      const targets: DetailTarget[] = [];
      const value = await readInsight(query, before.version, targets);
      if (session.current !== s) throw Error();
      const after = await permission(s.nonce, { insight: "check" });
      if (
        session.current !== s ||
        after.scope !== s.scope ||
        after.version !== before.version ||
        identity().role !== after.role
      )
        throw Error();
      for (const target of targets)
        links.push({ target, version: before.version, scope: s.scope });
      return {
        answer:Array.from(value).slice(0, 300).join("")+(Array.from(value).length>300?"…":""),
        lookup:"kind" in query?query:undefined
      };
    } catch (e) {
      if (e instanceof Error && e.message === "limit")
        return {answer:"利用上限です。時間をおいてください。"};
      if (session.current === s) session.current = { nonce: s.nonce };
      throw Error();
    }
  }
  async function detail(link: DetailLink) {
    const s = session.current;
    if (!s?.scope || s.scope !== link.scope) throw Error();
    async function validate() {
      const grant = await permission(s!.nonce, { insight: "check" });
      if (
        session.current !== s ||
        grant.scope !== link.scope ||
        grant.version !== link.version ||
        identity().role !== grant.role
      )
        throw Error();
    }
    await validate();
    if (session.current !== s) throw Error();
    const data = await readDetail(link.target, link.version);
    await validate();
    return data;
  }
  const bind = useCallback((nonce: string, scope?: string) => {
    session.current = { nonce, scope };
  }, []);
  return { run, reset, detail, bind };
}
