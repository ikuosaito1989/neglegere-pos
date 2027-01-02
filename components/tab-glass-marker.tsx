"use client";
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";
import { menuDragStart, menuDragEnd, type MenuDragEndDetail } from "./use-menu-drag";
import {tabNavigationPreparationKey,useNavigationPreparation} from "../lib/navigation-preparation";
import { nativeVisual, motionEase, type MotionHandle } from "../lib/pos-motion";

const duration = .33;
const offset = (index:number) => `translateX(${index * 100}%)`;
const opposite = (index:number,count:number) => `translateX(${-index * 100 / count}%)`;
type Props = {tab:number; tabs:readonly string[]; icons:readonly LucideIcon[]; disabled:readonly number[]; enabled:boolean};
type MotionControl = { move:(next:number,animate:boolean)=>void };

/** A visual lens only. The real buttons and authorized tab remain the sole
 * navigation/focus targets. The clipped, inert copy of the exact icons/text
 * counter-translates as the lens moves, producing optical magnification rather
 * than moving a second unrelated selected icon. No screen transition, read,
 * timer or storage write is gated on this nonessential compositor animation. */
export function TabGlassMarker({tab,tabs,icons,disabled,enabled}:Props) {
  const marker = useRef<HTMLSpanElement>(null),shape = useRef<HTMLSpanElement>(null),strip = useRef<HTMLSpanElement>(null),shine = useRef<HTMLSpanElement>(null);
  const current = useRef({tab,enabled});
  const control = useRef<MotionControl|null>(null);
  useLayoutEffect(()=>{
    const mark=marker.current,lens=shape.current,copy=strip.current,rim=shine.current,bar=mark?.parentElement;
    if(!mark||!lens||!copy||!rim||!bar)return;
    const media=window.matchMedia("(prefers-reduced-motion: reduce)");
    let sequence=0,animations:MotionHandle[]=[],pendingDrag:string|undefined;
    const count=tabs.length;
    function place(index:number){
      mark!.style.transform=offset(index);
      copy!.style.transform=opposite(index,count);
    }
    function readPosition(){
      const width=mark!.getBoundingClientRect().width;
      if(!width)return current.current.tab;
      try{
        const x=new DOMMatrixReadOnly(getComputedStyle(mark!).transform).m41/width;
        return Number.isFinite(x)?Math.min(count-1,Math.max(0,x)):current.current.tab;
      }catch{return current.current.tab;}
    }
    function readScale(){
      try{
        const m=new DOMMatrixReadOnly(getComputedStyle(lens!).transform);
        return [Math.max(1,m.a),Math.max(1,m.d)] as const;
      }catch{return [1,1] as const;}
    }
    function stop(){
      sequence++;
      for(const a of animations)a.cancel();
      animations=[];lens!.style.removeProperty("transform");rim!.style.removeProperty("opacity");
      delete mark!.dataset.glassMoving;
      delete mark!.dataset.glassPending;pendingDrag=undefined;
    }
    function snap(){
      stop();place(current.current.tab);
    }
    function move(next:number,animate:boolean,from=readPosition(),scale=readScale()){
      stop();place(next);
      if(!animate||!current.current.enabled||media.matches||document.hidden||!mark!.isConnected||typeof mark!.animate!=="function")return;
      if(Math.abs(next-from)<.001&&Math.max(...scale)<1.02)return;
      // Use only transform/opacity on a tiny fixed nav region. Every motion can
      // be interrupted from its actual displayed position, not its old target.
      const id=sequence;
      mark!.dataset.glassMoving="";
      const travel=nativeVisual(mark!,"transform",[offset(from),offset(next)],{duration,ease:motionEase.glass,
        onComplete:()=>{if(sequence===id){stop();place(next);}}});
      const optics=nativeVisual(copy!,"transform",[opposite(from,count),opposite(next,count)],{duration,ease:motionEase.glass});
      const expanding=nativeVisual(lens!,"transform",[
        `scale(${scale[0]},${scale[1]})`,"scale(1.33,1.20)","scale(1.24,1.17)","scale(1.08,1.07)","scale(1)"
      ],{duration,times:[0,.28,.59,.83,1],ease:[[.14,.8,.25,1],"easeOut","easeInOut","linear"]});
      const gleam=nativeVisual(rim!,"opacity",[0,1,.86,0],{duration,times:[0,.25,.65,1],ease:"linear"});
      animations=[travel,optics,expanding,gleam].filter((a):a is MotionHandle=>!!a);
      if(animations.length!==4)snap();
    }
    const motionControl={move};
    control.current=motionControl;
    snap();
    // Drag CSS follows the primary pointer directly. Before its override is
    // removed, pin the underlying transforms to the last real drag geometry.
    // The ordinary visit() still decides whether and when a tab may commit.
    function dragStart(){const from=readPosition();stop();place(from);}
    function dragEnd(event:Event){
      const from=readPosition(),scale=readScale(),next=(event as CustomEvent<MenuDragEndDetail>).detail?.index;
      stop();place(from);
      const id=sequence;
      queueMicrotask(()=>{
        if(sequence!==id||!mark!.isConnected)return;
        const key=next===undefined?undefined:tabNavigationPreparationKey(next);
        // Pointer release may start a slow catalog/report read. Hold its real
        // preview position with a quiet pending style; never fly back to the
        // old tab and then forward again when the new screen commits. The
        // real aria-current button continues to identify the displayed tab.
        if(next!==current.current.tab&&key&&useNavigationPreparation.getState().pendingKey===key&&current.current.enabled&&!media.matches&&!document.hidden){
          pendingDrag=key;mark!.dataset.glassPending="";return;
        }
        move(current.current.tab,true,from,scale);
      });
    }
    const unsubscribePending=useNavigationPreparation.subscribe(state=>{
      if(pendingDrag&&state.pendingKey!==pendingDrag)move(current.current.tab,true);
    });
    const visibility=()=>{if(document.hidden)snap();};
    const motionPreference=()=>{if(media.matches)snap();};
    // The positions are percentages and stay aligned when the viewport resizes.
    // Cancel an in-progress lens so its expanded edge cannot get stranded.
    let barWidth=bar.getBoundingClientRect().width;
    const resize=()=>{
      const width=bar.getBoundingClientRect().width;if(Math.abs(width-barWidth)<.5)return;
      barWidth=width;snap();
    };
    const observer=typeof ResizeObserver==="function"?new ResizeObserver(resize):undefined;
    observer?.observe(bar);
    bar.addEventListener(menuDragStart,dragStart);bar.addEventListener(menuDragEnd,dragEnd);
    media.addEventListener?.("change",motionPreference);
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pagehide",snap);window.addEventListener("blur",snap);window.addEventListener("resize",resize);
    return()=>{
      stop();if(control.current===motionControl)control.current=null;
      unsubscribePending();observer?.disconnect();bar.removeEventListener(menuDragStart,dragStart);bar.removeEventListener(menuDragEnd,dragEnd);
      media.removeEventListener?.("change",motionPreference);
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("pagehide",snap);window.removeEventListener("blur",snap);window.removeEventListener("resize",resize);
    };
  },[tabs.length]);
  useLayoutEffect(()=>{
    const previous=current.current;
    current.current={tab,enabled};
    if(previous.tab!==tab||previous.enabled!==enabled)control.current?.move(tab,previous.enabled&&enabled&&previous.tab!==tab);
  },[tab,enabled]);

  return <span ref={marker} className="tab-marker" aria-hidden="true"
    style={{"--tab-start":tab*100+"%"} as CSSProperties}>
    <span ref={shape} className="tab-glass-shape">
      <span ref={shine} className="tab-glass-shine"/>
      <span className="tab-glass-optics">
        <span ref={strip} className="tab-glass-strip">
          {tabs.map((title,index)=>{
            const Icon=icons[index];
            return <span key={title} className="tab-glass-item" data-current={index===tab||undefined}
              data-disabled={disabled.includes(index)||undefined}><Icon aria-hidden="true"/>{title}</span>;
          })}
        </span>
      </span>
    </span>
  </span>;
}
