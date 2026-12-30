import { useCallback, useEffect, useRef } from "react";
import { identity, permission, readToolInsight, readDetail, readStoreQuery } from "../lib/insights";
import { remoteId, useShared } from "../lib/shared";

import type { DetailTarget } from "../lib/store-questions";
import { validateToolPlan } from "../lib/tool-analysis-plan";
import { validateStoreQuery, canUseStockDefault, queryRequiresOwner } from "../lib/store-query";
import { presentQueryConfirmation, type QueryPresentation } from "../lib/query-presentation";
import { confirmationReply, confirmationPrefix, confirmationExpired, confirmationDeclined } from "../lib/query-confirmation";
import { describeTool } from "../lib/tool-aggregate";

export type DetailLink = {
  target: DetailTarget;
  version: number;
  scope: string;
};
type Pending = { messageId: string; expires: number; date: string; raw: Record<string, unknown>; question: string; history: string[] };
type Session = { nonce: string; scope?: string; pending?: Pending };
const jstDate = () => new Date(Date.now()+9*3600000).toISOString().slice(0,10);
type InsightResult = {answer:string;authorized:boolean;presentation?:QueryPresentation};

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
    messageId: string,
  ): Promise<InsightResult> {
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
    s.pending=undefined;
    function awaitConfirmation(candidate: string, body: Record<string, unknown>): InsightResult {
      const answer=confirmationPrefix+candidate;
      // Do not offer confirmation of a partially displayed query.
      if(!candidate || Array.from(answer).length>300)
        return {answer:"条件が複雑なため、知りたい内容をもう少し具体的に教えてください。",authorized:true};
      s!.pending={messageId,expires:Date.now()+5*60_000,date:jstDate(),raw:{role,scope,version,...body},question,history:[...history]};
      return {answer,authorized:true};
    }
    async function verify(){
      const grant=await permission(nonce,{insight:"check"});
      if(session.current!==s||grant.scope!==scope||grant.version!==version||grant.role!==role||identity().role!==role)throw Error();
    }
    try{
      await verify();
      s.scope=scope;
      if(raw.ownerOnly===true)return {answer:"管理者のみ確認できるデータです。",authorized:true};
      if(raw.query!==undefined){
        const query=validateStoreQuery(raw.query,question,history);
        if(!query)return {answer:"質問の条件を正確に特定できなかったため、回答できません。",authorized:true};
        if(queryRequiresOwner(query)&&role!=="owner")return {answer:"管理者のみ確認できるデータです。",authorized:true};
        if(query.confirm&&!canUseStockDefault(query,question))return awaitConfirmation(presentQueryConfirmation(query),{query:{...query,confirm:false}});
        const targets:DetailTarget[]=[];
        let presentation:QueryPresentation|undefined;
        const answer=await readStoreQuery({...query,confirm:false},version,targets,value=>presentation=value,{nonce,scope});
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
        return awaitConfirmation(candidate ? candidate+"を確認したいですか？"+(plan.stockLimit>=0?"（在庫"+plan.stockLimit+"個以下）":"")+(plan.includeEmpty?"（取引のない日・商品も含む）":"") : "",{plan:{...plan,confirm:false}});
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
  async function confirm(question:string, previous:{id:string;answer?:string}|undefined, links:DetailLink[], messageId:string):Promise<InsightResult|undefined>{
    const s=session.current;
    const pending=s?.pending;
    if(s)s.pending=undefined;
    const reply=confirmationReply(question);
    if(!reply || !previous?.answer?.startsWith(confirmationPrefix))return;
    if(reply==="no")return {answer:confirmationDeclined,authorized:false};
    if(!s || !pending || previous.id!==pending.messageId || Date.now()>=pending.expires || jstDate()!==pending.date)
      return {answer:confirmationExpired,authorized:false};
    // Same candidate, original user literals, nonce, role, scope and snapshot.
    // run rechecks the grant before and after reading, with no Luna request.
    return run(pending.raw,s.nonce,pending.question,pending.history,links,messageId);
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
  return { run, confirm, prepare, reset, detail, bind };
}
