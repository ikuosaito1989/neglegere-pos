import { useCallback, useEffect, useRef } from "react";
import { identity, permission, readToolInsight, readDetail, readStoreQuery } from "../lib/insights";
import { remoteId, useShared } from "../lib/shared";

import type { DetailTarget } from "../lib/store-questions";
import { validateToolPlan } from "../lib/tool-analysis-plan";
import { validateStoreQuery } from "../lib/store-query";
import type { QueryPresentation } from "../lib/query-presentation";
import { describeStoreQuery } from "../lib/query-runtime";
import { describeTool } from "../lib/tool-aggregate";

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

  function prepare() {
    if(!session.current)session.current={nonce:crypto.randomUUID()};
    return session.current.nonce;
  }
  async function run(
    response: unknown,
    nonce: string,
    question: string,
    history: string[],
    links: DetailLink[],
  ): Promise<{answer:string;authorized:boolean;presentation?:QueryPresentation}> {
    const s=session.current;
    if(!response||typeof response!=="object"||!s||s.nonce!==nonce)throw Error();
    const raw=response as Record<string,unknown>;
    if(!remoteId||raw.unavailable===true){
      if(remoteId)throw Error();
      return {answer:"本人確認できる共有店舗を開いてください。端末だけの店舗は対象外です。",authorized:false};
    }
    const {role}=identity();
    if(typeof raw.code==="string"&&/^[a-f0-9]{16}$/.test(raw.code)&&role==="staff")
      return {answer:"管理者にこのコードを見せてください。スタッフの権限編集から10分間の許可を受けた後、この画面で同じ質問を送ってください。\n"+raw.code,authorized:false};
    if(raw.role!==role||typeof raw.scope!=="string"||!/^[a-f0-9]{64}$/.test(raw.scope)||typeof raw.version!=="number"||!Number.isSafeInteger(raw.version)||(s.scope&&s.scope!==raw.scope))throw Error();
    const scope=raw.scope,version=raw.version;
    async function verify(){
      const grant=await permission(nonce,{insight:"check"});
      if(session.current!==s||grant.scope!==scope||grant.version!==version||grant.role!==role||identity().role!==role)throw Error();
    }
    try{
      await verify();
      s.scope=scope;
      if(raw.query!==undefined){
        const query=validateStoreQuery(raw.query,question,history);
        if(!query)return {answer:"質問の条件を正確に特定できなかったため、回答できません。",authorized:true};
        if(query.confirm)return {answer:"条件を確認させてください。もしかして「"+describeStoreQuery(query).slice(0,220)+"」という意味ですか？",authorized:true};
        const targets:DetailTarget[]=[];
        let presentation:QueryPresentation|undefined;
        const answer=await readStoreQuery(query,version,targets,value=>presentation=value);
        await verify();
        for(const target of targets)links.push({target,version,scope});
        return {answer:Array.from(answer).slice(0,300).join(""),authorized:true,presentation};
      }
      // Legacy read-only function path retained only for compatibility and specialized operations.
      // The model provides a typed function call, never text to be parsed into a query.
      // The validation checks allowed arguments and product input, without question patterns.
      const plan=validateToolPlan(raw.plan,question,history);
      if(plan.action==="clarify")return {answer:"質問の条件を正確に特定できなかったため、回答できません。",authorized:true};
      if(plan.confirm){
        const candidate=describeTool(plan);
        return {answer:"質問の条件を正確に特定できませんでした。"+(candidate?" もしかして「"+candidate+"」という意味ですか？":""),authorized:true};
      }
      if(plan.action==="cash"&&role!=="owner")return {answer:"レジの現金残高は管理者のみ確認できます。",authorized:true};
      const targets:DetailTarget[]=[];
      const value=await readToolInsight(plan,version,targets);
      await verify();
      for(const target of targets)links.push({target,version,scope});
      return {answer:Array.from(value).slice(0,300).join("")+(Array.from(value).length>300?"…":""),authorized:true};
    }catch(e){
      if(session.current===s)session.current={nonce:s.nonce};
      throw e;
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
  return { run, prepare, reset, detail, bind };
}
