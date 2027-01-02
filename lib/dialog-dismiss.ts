import {createMotionTrack,nativeVisual,motionEnabled,type MotionHandle} from "./pos-motion";
import {detailMotionSeconds,detailMotionEase} from "./motion-timing";
import {takeBackRelease} from "./back-drag-presentation";

const exits=new WeakMap<HTMLDialogElement,()=>void>();
function backdropAlpha(node:HTMLDialogElement){
  const color=getComputedStyle(node,"::backdrop").backgroundColor;
  const match=color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
  return match?Number(match[1]):color==="transparent"?0:.4;
}
/** User-approved close/cancel only. Never use for permission loss, newly
 * available work, commit results, or external teardown. Keep the actual
 * modal mounted and inert to pointer interaction until its one exit ends. */
export function dismissCenteredDialog(target:HTMLDialogElement|null,close?:()=>void){
  if(!target?.open||exits.has(target))return;
  const node=target;
  const done=close??(()=>node.close());
  const gesture=takeBackRelease(node);
  if(gesture&&gesture.offset>=gesture.width-1||!motionEnabled()){done();return;}
  const pointer=node.style.pointerEvents,transform=node.style.transform,opacity=node.style.opacity;
  const alpha=backdropAlpha(node);
  let pending=true,timer:number|undefined,shape:MotionHandle|undefined,fade:MotionHandle|undefined;
  const shade=createMotionTrack(alpha,value=>node.style.setProperty("--pos-dialog-exit-shade",String(value)));
  const blockKey=(event:KeyboardEvent)=>{event.preventDefault();event.stopImmediatePropagation();};
  function cleanup(){
    if(!pending)return;pending=false;clearTimeout(timer);shape?.cancel();fade?.cancel();shade.destroy();
    node.removeEventListener("close",cleanup);node.removeEventListener("keydown",blockKey,true);exits.delete(node);
    node.removeAttribute("data-pos-dialog-exit");node.style.removeProperty("--pos-dialog-exit-shade");
    node.style.pointerEvents=pointer;node.style.transform=transform;node.style.opacity=opacity;
  }
  function finish(){const valid=pending&&node.isConnected&&node.open;cleanup();if(valid)done();}
  exits.set(node,cleanup);node.addEventListener("close",cleanup,{once:true});node.addEventListener("keydown",blockKey,true);
  node.dataset.posDialogExit="";node.style.pointerEvents="none";
  shade.jump(alpha);shade.settle(0,detailMotionSeconds);
  shape=nativeVisual(node,"transform",["translateY(0px) scale(1)","translateY(10px) scale(.97)"],{duration:detailMotionSeconds,ease:detailMotionEase});
  fade=nativeVisual(node,"opacity",[1,0],{duration:detailMotionSeconds,ease:detailMotionEase,onComplete:finish});
  if(!shape||!fade){finish();return;}
  timer=window.setTimeout(finish,detailMotionSeconds*1000+60);
}
