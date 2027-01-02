import {captureDetailScroll} from "./scroll";
import {create} from "zustand";
import {loadingDelay} from "./loading";
import {flushSync} from "react-dom";
import {detailTransition,setNavigationCancellation} from "./detail-transition";
import {capturePageLifecycle,pageLifecycleEnded} from "./page-lifecycle";

// Only navigation preparation: saving and initial shared-store synchronization
// retain their existing progress and transaction controls.
export const useNavigationPreparation=create(()=>({visible:false,label:"読み込み中…",pendingKey:null as string|null}));
export function tabNavigationPreparationKey(index:number){return index===0||index===1?"tab:catalog":index===3?"tab:reports":undefined;}
type Pending={key:string;controller:AbortController;timer:ReturnType<typeof setTimeout>;deadline:ReturnType<typeof setTimeout>;focus:Element|null};
let pending:Pending|undefined;
function finish(entry:Pending,restore=false){
  clearTimeout(entry.timer);clearTimeout(entry.deadline);
  if(pending!==entry)return;
  pending=undefined;
  useNavigationPreparation.setState({visible:false,pendingKey:null});
  if(restore&&entry.focus instanceof HTMLElement&&entry.focus.isConnected){requestAnimationFrame(()=>entry.focus instanceof HTMLElement&&entry.focus.isConnected&&entry.focus.focus({preventScroll:true}));}
}
export function cancelNavigationPreparation(){
  const entry=pending;if(!entry)return;
  entry.controller.abort();finish(entry,true);
}
if(typeof window!=="undefined"){
  setNavigationCancellation(cancelNavigationPreparation);
  window.addEventListener("popstate",cancelNavigationPreparation);
  window.addEventListener("pagehide",cancelNavigationPreparation);
  window.addEventListener("storage",e=>{if(e.key==="pos.remote"||e.key==="pos.session"||e.key?.startsWith("pos.sharedScopeBlocked:")||e.key?.startsWith("pos.sharedConfirmedRole:"))cancelNavigationPreparation();});
}
/** Keep the departing screen mounted while the destination payload is ready.
 * Exactly one successful commit. Superseded/abandoned async reads cannot navigate. */
export async function prepareNavigation<T>(key:string,read:(signal:AbortSignal)=>Promise<T>,commit:(value:T)=>void,current:()=>boolean,slide=true):Promise<boolean>{
  if(pending?.key===key)return false;
  cancelNavigationPreparation();
  // Capture the origin before an async preparation overlay can change page/focus geometry.
  const capturedScroll=slide?captureDetailScroll("forward"):undefined;
  const lifecycle=capturePageLifecycle();
  const controller=new AbortController();
  const entry:Pending={key,controller,focus:document.activeElement,timer:setTimeout(()=>{if(pending===entry)useNavigationPreparation.setState({visible:true,label:key==="tab:catalog"||key==="register:catalog"?"商品を読み込んでいます…":"読み込み中…"});},loadingDelay),deadline:setTimeout(()=>controller.abort("timeout"),25000)};
  pending=entry;
  useNavigationPreparation.setState({pendingKey:key});
  const valid=()=>pending===entry&&!controller.signal.aborted&&!pageLifecycleEnded(lifecycle)&&current();
  try{
    const value=await Promise.race([read(controller.signal),new Promise<never>((_,reject)=>controller.signal.addEventListener("abort",()=>reject(controller.signal.reason),{once:true}))]);
    if(!valid())return false;
    // For a fast read the original opaque viewport is still available for
    // the ordinary slide. Once the delayed overlay is visible, release it
    // together with the prepared destination in one commit, without taking
    // a snapshot of the overlay or briefly revealing the departing screen.
    clearTimeout(entry.timer);clearTimeout(entry.deadline);
    const overlayVisible=useNavigationPreparation.getState().visible;
    let committed=false;
    const apply=()=>{
      if(!valid())return false as const;
      if(overlayVisible)useNavigationPreparation.setState({visible:false});
      commit(value);committed=true;
    };
    if(slide)await detailTransition("forward",apply,{capturedScroll,immediate:overlayVisible});
    else flushSync(apply);
    return committed;
  }catch(error){
    if(controller.signal.aborted&&controller.signal.reason!=="timeout"||pending!==entry||pageLifecycleEnded(lifecycle)||!current())return false;
    if(controller.signal.reason==="timeout")throw Error("読み込みに時間がかかっています。もう一度お試しください。");
    throw error;
  }finally{finish(entry);}
}
