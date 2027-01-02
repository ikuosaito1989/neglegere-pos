/** POS's presentation engine. Gesture ownership, guards and business
 * commits remain with their existing callers. All times here are seconds.
 * Never await decorative motion before starting a read or write. */
import { animate, motionValue, NativeAnimation, frame, cancelFrame, type AnimationPlaybackControlsWithThen, type NativeAnimationOptions } from "motion";

export const motionEase = {out:"easeOut" as const, detail:[.22,.76,.23,1] as [number,number,number,number], glass:[.20,.77,.24,1] as [number,number,number,number]} ;
export function motionEnabled(){
  return typeof document !== "undefined" && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
export type MotionHandle = {cancel:()=>void};

/** Native compositor motion via Motion. The owner can release every effect
 * synchronously (including viewport pseudo-elements) on scope invalidation.
 * The low-level NativeAnimation API uses milliseconds, unlike animate(). */
export function nativeVisual(node:HTMLElement|SVGElement, property:string, keyframes:(string|number)[],
  options:Omit<NativeAnimationOptions,"element"|"name"|"keyframes"|"duration"> & {duration:number}):MotionHandle|undefined {
  if(!motionEnabled()||!node.isConnected||typeof node.animate!=="function")return;
  try{
    const before=options.pseudoElement?new Set(document.getAnimations()):undefined;
    let alive=true;
    const animation=new NativeAnimation({element:node,name:property,keyframes,...options,duration:options.duration*1000,delay:(options.delay??0)*1000,onComplete:()=>{if(alive)options.onComplete?.();}});
    // Never animate an actual document element when a WebView silently ignores
    // the pseudo-element option. Cancel before paint.
    if(options.pseudoElement&&!document.getAnimations().some(a=>!before?.has(a)&&(a.effect as KeyframeEffect|null)?.pseudoElement===options.pseudoElement)){
      animation.cancel();return;
    }
    return {cancel:()=>{alive=false;animation.cancel();}};
  }catch{return;}
}

/** Numeric tracks keep pointer motion outside React. Motion's render frame
 * coalesces DOM writes; direct jumps apply synchronously for gesture release.
 * Interruption never calls an obsolete completion callback. */
export function createMotionTrack(initial:number, paint:(number:number)=>void){
  const value=motionValue(initial);
  let animation:AnimationPlaybackControlsWithThen|undefined;
  let revision=0,disposed=false;
  const render=()=>{if(!disposed)paint(value.get());};
  const unsubscribe=value.on("change",()=>frame.render(render));
  function cancel(){revision++;animation?.stop();animation=undefined;cancelFrame(render);}
  function jump(next:number){if(disposed)return;cancel();value.jump(next);cancelFrame(render);render();}
  function follow(next:number){if(disposed)return;if(animation)cancel();value.set(next);}
  function settle(target:number,duration=.13,done?:()=>void,ease:"easeOut"|"linear"|"easeInOut"="easeOut"){
    if(disposed)return;
    cancel();const id=revision;
    const complete=()=>{if(disposed||revision!==id)return;animation=undefined;value.jump(target);cancelFrame(render);render();done?.();};
    if(!motionEnabled()||Math.abs(value.get()-target)<.01){complete();return;}
    animation=animate(value,target,{duration,ease,onComplete:complete});
  }
  function destroy(){if(disposed)return;disposed=true;cancel();unsubscribe();value.destroy();}
  return {get:()=>value.get(),jump,follow,settle,cancel,destroy};
}
