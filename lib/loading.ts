import { useSyncExternalStore } from "react";
import { create } from "zustand";

export const loadingDelay=300;
type Operation = {
  id: number;
  startedAt: number;
  label: string;
  presentation?: "dialog";
  progress?: { loaded: number; total: number };
  cancel?: () => void;
};
let sequence=0;
export const useLoading = create<{ operations: Operation[] }>(() => ({operations: []}));
export function visibleLoadingOperation(now=performance.now()){
  return useLoading.getState().operations.findLast(operation=>now-operation.startedAt>=loadingDelay);
}
// The store locks the controls immediately. Only its visual projection waits.
// Progress replacements retain id and start time; stopping a short operation
// cancels its timer, so it cannot flash later or reset another operation's delay.
function subscribeVisible(notify:()=>void){
  let timer:ReturnType<typeof setTimeout>|undefined;
  function schedule(){
    clearTimeout(timer);
    const now=performance.now();
    const remaining=Math.min(...useLoading.getState().operations.map(operation=>loadingDelay-(now-operation.startedAt)).filter(delay=>delay>0));
    if(Number.isFinite(remaining))timer=setTimeout(schedule,Math.ceil(remaining));
    notify();
  }
  const unsubscribe=useLoading.subscribe(schedule);schedule();
  return ()=>{clearTimeout(timer);unsubscribe();};
}
export function useVisibleLoading(){return useSyncExternalStore(subscribeVisible,visibleLoadingOperation,()=>undefined);}
function add(label:string,extra:Pick<Operation,"presentation"|"cancel">={}){
  const operation:Operation={id:++sequence,startedAt:performance.now(),label,...extra};
  useLoading.setState(({operations})=>({operations:[...operations,operation]}));
  return operation;
}
function stop(id:number){useLoading.setState(({operations})=>({operations:operations.filter(entry=>entry.id!==id)}));}
export function startLoading(label: string,presentation?:"dialog") {
  const operation=add(label,{presentation});
  return ()=>stop(operation.id);
}
export async function withLoading<T>(label: string, run: () => Promise<T>,presentation?:"dialog") {
  const stop = startLoading(label,presentation);
  try {return await run();} finally {stop();}
}
export function startTrackedLoading(label: string, cancel: () => void) {
  const operation=add(label,{cancel});
  return {
    progress(loaded: number, total: number) {
      useLoading.setState(({ operations }) => ({operations:operations.map(entry=>entry.id===operation.id?{...entry,progress:{loaded,total}}:entry)}));
    },
    stop(){stop(operation.id);},
  };
}
/** Cooperative checkpoint for bounded CPU-heavy drawing/encoding loops. */
export function yieldToBrowser(){return new Promise<void>(resolve=>setTimeout(resolve,0));}
export function browserWorkBudget(){
  let since=performance.now();
  return async()=>{if(performance.now()-since>=12){await yieldToBrowser();since=performance.now();}};
}
