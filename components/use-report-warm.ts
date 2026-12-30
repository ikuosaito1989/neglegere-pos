import {useEffect,useState} from "react";
import {useLiveQuery} from "dexie-react-hooks";
import {useCartDrafts} from "../lib/cart-drafts";
import {captureReportScope} from "../lib/report-read";
import {ensureReportIndex} from "../lib/report-index";
import {useShared} from "../lib/shared";
import {useLoading} from "../lib/loading";

// The initial index is a derived local projection of an already-authorized
// snapshot. Never put the build on shop initialization or the checkout path.
// Warm only after a quiet period away from the register tab. A foreground report read can
// resume the exact same persisted cursor without waiting on the idle job.
export function useReportWarm(enabled:boolean,tab:number){
  const {ready,scope,epoch,busy}=useCartDrafts();
  const blocked=useShared(state=>state.refreshing||state.syncingInitial||state.confirmationPaused||!!state.pendingCount||!!state.syncError||
    !!state.error||state.offline||state.active?.role==="cashier");
  const loading=useLoading(state=>state.operations.length>0);
  const allowed=enabled&&ready&&tab!==2&&!blocked&&!busy&&!loading;
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    const change=()=>setVisible(!document.hidden);
    change();document.addEventListener("visibilitychange",change);
    window.addEventListener("pageshow",change);
    return ()=>{document.removeEventListener("visibilitychange",change);window.removeEventListener("pageshow",change)};
  },[]);
  // Track only readiness, not the partial revision, so every 500-row commit
  // doesn't start a new job. A later full snapshot invalidation wakes this.
  const built=useLiveQuery(async()=>{
    if(!allowed||!visible)return undefined;
    const captured=captureReportScope();
    if(!captured.current())return undefined;
    const row=await captured.database.reportTotals.get("global");
    return captured.current()?Boolean(row?.ready):undefined;
  },[allowed,visible,scope,epoch,tab]);
  useEffect(()=>{
    if(!allowed||!visible||built!==false)return;
    const captured=captureReportScope();
    let live=true;
    const guard=()=>{
      const shared=useShared.getState(),cart=useCartDrafts.getState();
      if(!live||document.hidden||!captured.current()||shared.refreshing||shared.syncingInitial||
        shared.confirmationPaused||shared.pendingCount||shared.syncError||cart.busy||!cart.ready||
        cart.scope!==scope||cart.epoch!==epoch||useLoading.getState().operations.length)
        throw Error("idle-report-paused");
    };
    const nextIdle=()=>new Promise<void>(resolve=>{
      // Safari has no requestIdleCallback in some versions; a small delay
      // between bounded chunks still gives interactive work priority.
      if(typeof window.requestIdleCallback==="function")window.requestIdleCallback(()=>resolve(),{timeout:500});
      else window.setTimeout(resolve,24);
    });
    const launch=window.setTimeout(()=>{
      void nextIdle().then(()=>ensureReportIndex(captured.database,guard,nextIdle)).catch(()=>{/* readiness or activity changes may resume, no retry loop */});
    },750);
    return ()=>{live=false;window.clearTimeout(launch)};
  },[allowed,visible,built,scope,epoch,tab]);
}
