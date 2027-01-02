/** POS's presentation engine. Gesture ownership, guards and business
 * commits remain with their existing callers. All times here are seconds.
 * Never await decorative motion before starting a read or write. */
import { animate, motionValue, NativeAnimation, frame, cancelFrame, type AnimationPlaybackControlsWithThen, type NativeAnimationOptions } from "motion";

import {detailMotionEase,releaseSpringEase} from "./motion-timing";

export const motionEase = {out:"easeOut" as const, detail:detailMotionEase, glass:[.20,.77,.24,1] as [number,number,number,number]} ;
export function motionEnabled(){
  return typeof document !== "undefined" && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
export type MotionHandle = {cancel:()=>void};

// Only running effects subscribe. One shared owner handles a preference or
// visibility change, rather than an event listener for every mounted row.
const interruptions=new Set<()=>void>();
let detachInterruptions:(()=>void)|undefined;
function watchInterruption(stop:()=>void){
  interruptions.add(stop);
  if(!detachInterruptions){
    const media=window.matchMedia("(prefers-reduced-motion: reduce)");
    const notify=()=>{if(!motionEnabled())for(const callback of [...interruptions])callback();};
    const hide=()=>{for(const callback of [...interruptions])callback();};
    media.addEventListener?.("change",notify);document.addEventListener("visibilitychange",notify);window.addEventListener("pagehide",hide);
    detachInterruptions=()=>{media.removeEventListener?.("change",notify);document.removeEventListener("visibilitychange",notify);window.removeEventListener("pagehide",hide);};
  }
  return ()=>{
    interruptions.delete(stop);
    if(!interruptions.size){detachInterruptions?.();detachInterruptions=undefined;}
  };
}


/** Native compositor motion via Motion. The owner can release every effect
 * synchronously (including viewport pseudo-elements) on scope invalidation.
 * The low-level NativeAnimation API uses milliseconds, unlike animate(). */
export function nativeVisual(node:HTMLElement|SVGElement, property:string, keyframes:(string|number)[],
  options:Omit<NativeAnimationOptions,"element"|"name"|"keyframes"|"duration"> & {duration:number}):MotionHandle|undefined {
  if(!motionEnabled()||!node.isConnected||typeof node.animate!=="function")return;
  try{
    const before=options.pseudoElement?new Set(document.getAnimations()):undefined;
    let alive=true,unwatch:(()=>void)|undefined;
    const animation=new NativeAnimation({element:node,name:property,keyframes,...options,duration:options.duration*1000,delay:(options.delay??0)*1000,onComplete:()=>{unwatch?.();if(alive)options.onComplete?.();}});
    // Never animate an actual document element when a WebView silently ignores
    // the pseudo-element option. Cancel before paint.
    if(options.pseudoElement&&!document.getAnimations().some(a=>!before?.has(a)&&(a.effect as KeyframeEffect|null)?.pseudoElement===options.pseudoElement)){
      animation.cancel();return;
    }
    const cancel=()=>{alive=false;unwatch?.();animation.cancel();};
    unwatch=watchInterruption(()=>{
      if(!alive)return;
      if(options.repeat===Infinity||!node.isConnected||animation.state==="idle"||
        node instanceof HTMLDialogElement&&!node.open)cancel();
      else{unwatch?.();try{animation.complete();}catch{cancel();}}
    });
    return {cancel};
  }catch{return;}
}

/** Numeric tracks keep pointer motion outside React. Motion's render frame
 * coalesces DOM writes; direct jumps apply synchronously for gesture release.
 * Interruption never calls an obsolete completion callback. */
export function createMotionTrack(initial:number, paint:(number:number)=>void){
  const value=motionValue(initial);
  let animation:AnimationPlaybackControlsWithThen|undefined;
  let revision=0,disposed=false,unwatch:(()=>void)|undefined;
  const render=()=>{if(!disposed)paint(value.get());};
  const unsubscribe=value.on("change",()=>frame.render(render));
  function cancel(){revision++;unwatch?.();unwatch=undefined;animation?.stop();animation=undefined;cancelFrame(render);}
  function jump(next:number){if(disposed)return;cancel();value.jump(next);cancelFrame(render);render();}
  function follow(next:number){if(disposed)return;if(animation)cancel();value.set(next);}
  function settle(target:number,duration=.13,done?:()=>void,ease:"easeOut"|"linear"|"easeInOut"="easeOut",spring=false,velocity?:number){
    if(disposed)return;
    cancel();const id=revision;
    const complete=()=>{if(disposed||revision!==id)return;unwatch?.();unwatch=undefined;animation=undefined;value.jump(target);cancelFrame(render);render();done?.();};
    if(!motionEnabled()||Math.abs(value.get()-target)<.01){complete();return;}
    // Motion's duration/bounce solver ignores velocity. Normalize a
    // critically-damped release curve to the same duration as entry/exit
    // while preserving the actual starting position and bounded velocity.
    const release=velocity!==undefined&&spring?{duration,ease:releaseSpringEase(target-value.get(),velocity,duration)}:undefined;
    animation=animate(value,target,{...(release??(spring?{type:"spring" as const,duration,bounce:0}:{duration,ease})),onComplete:complete});
    unwatch=watchInterruption(()=>{if(disposed||revision!==id)return;animation?.stop();complete();});
  }
  function destroy(){if(disposed)return;disposed=true;cancel();unsubscribe();value.destroy();}
  return {get:()=>value.get(),jump,follow,settle,cancel,destroy};
}
