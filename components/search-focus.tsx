"use client";
import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";

import { useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode,type RefObject } from "react";
import { ChevronLeft,SlidersHorizontal } from "lucide-react";
import { Button } from "./button";
import "./search-focus.css";
import {lockSearchScroll} from "../lib/search-scroll-guard";

/** Keep the original search input mounted while the native keyboard opens.
 * A mobile viewport overlay uses visualViewport rather than a keyboard-height
 * guess. No simulated keyboard, no duplicated inputs or selected records. */
export function useSearchFocus(enabled=true,providedRoot?:RefObject<HTMLElement|null>){
  const [node,attach]=useState<HTMLElement|null>(null);
  const input=useRef<HTMLInputElement|null>(null);
  const baseline=useRef({height:0,width:0,shrunk:false});
  const [requested,setActive]=useState(false);
  const active=enabled&&requested;
  const finish=useCallback(()=>{
    input.current?.blur();
    input.current=null;
    setActive(false);
  },[]);
  const onFocus=useCallback((event:React.FocusEvent<HTMLInputElement>)=>{
    if(!enabled||!matchMedia("(max-width: 600px)").matches)return;
    if(active)return;
    input.current=event.currentTarget;
    baseline.current={height:window.visualViewport?.height??window.innerHeight,width:window.innerWidth,shrunk:false};
    setActive(true);
  },[active,enabled]);
  // Defer exiting after blur to allow the intended row/button to receive the
  // click at its original position. The viewport's eventual keyboard-close
  // resize also exits; tapping another filter does not lose selection.
  function onBlur(){
    setTimeout(()=>{
      if(input.current!==document.activeElement && !(providedRoot?.current??node)?.contains(document.activeElement))finish();
    },180);
  }
  useLayoutEffect(()=>{
    if(!active)return;
    const surface=providedRoot?.current??node;
    if(!surface)return;
    const viewport=window.visualViewport;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    function measure(){
      if(!surface?.isConnected)return;
      const width=window.innerWidth,height=viewport?.height??window.innerHeight;
      if(width!==baseline.current.width){
        baseline.current={width,height,shrunk:false};
      }
      if(height<baseline.current.height-100)baseline.current.shrunk=true;
      if(baseline.current.shrunk&&height>=baseline.current.height-28){
        finish();return;
      }
      surface.style.setProperty("--search-height",height+"px");
      surface.style.setProperty("--search-top",(viewport?.offsetTop??0)+"px");
      surface.style.setProperty("--search-left",(viewport?.offsetLeft??0)+"px");
      surface.style.setProperty("--search-width",(viewport?.width??width)+"px");
    }
    function back(){finish();}
    function escape(e:KeyboardEvent){
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();finish();}
    }
    measure();
    const unlockSearchScroll=lockSearchScroll(surface);
    viewport?.addEventListener("resize",measure);
    viewport?.addEventListener("scroll",measure);
    window.addEventListener("resize",measure);
    window.addEventListener("popstate",back);
    surface.addEventListener("keydown",escape,true);
    return()=>{
      unlockSearchScroll();
      document.body.style.overflow=previousOverflow;
      viewport?.removeEventListener("resize",measure);
      viewport?.removeEventListener("scroll",measure);
      window.removeEventListener("resize",measure);
      window.removeEventListener("popstate",back);
      surface.removeEventListener("keydown",escape,true);
      for(const property of ["--search-height","--search-top","--search-left","--search-width"])surface.style.removeProperty(property);
    };
  },[active,finish,node,providedRoot]);
  useEffect(()=>()=>{input.current=null;},[]);
  useEffect(()=>{if(!enabled&&requested)queueMicrotask(finish);},[enabled,requested,finish]);
  return {attach,active,finish,onFocus,onBlur,attribute:active?"":undefined};
}

export function SearchFocusHeader({title,finish}:{title:string;finish:()=>void}){
  return <header className="search-focus-heading">
    <Button variant="ghost" size="icon" type="button" data-back="search" aria-label="検索を閉じる" onClick={finish}><ChevronLeft aria-hidden="true"/></Button>
    <strong>{title}</strong><Button variant="ghost" type="button" onClick={finish}>完了</Button>
  </header>;
}
export function SearchFilterButton({onClick,active=false}:{onClick:()=>void;active?:boolean}){
  return <Button type="button" variant="outline" className="search-filter-trigger" aria-label="絞り込み・並び替え" aria-description={active?"条件設定中":undefined} aria-haspopup="dialog" onClick={onClick}>
    <SlidersHorizontal size={16} aria-hidden="true"/>絞り込み・並び替え{active&&<span className="search-filter-dot" aria-hidden="true">●</span>}
  </Button>;
}
export function SearchFilterSheet({children,count,apply,reset,close}:{children:ReactNode;count:string;apply:()=>void;reset:()=>void;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog data-sheet-panel ref={dialog} className="search-filter-sheet" aria-label="絞り込み・並び替え"
    onCancel={e=>{e.preventDefault();dismissBottomSheet(dialog.current,close);}} onClick={e=>{if(e.target===dialog.current&&e.clientY<dialog.current.getBoundingClientRect().top)dismissBottomSheet(dialog.current,close);}}>
    <BottomSheetGrip/>
    <div className="search-filter-heading"><h2>絞り込み・並び替え</h2><Button variant="ghost" type="button" size="icon" data-sheet-dismiss aria-label="絞り込みを閉じる" onClick={()=>dismissBottomSheet(dialog.current,close)}>×</Button></div>
    <div className="search-filter-fields">{children}</div>
    <div className="search-filter-footer"><Button variant="outline" type="button" onClick={reset}>リセット</Button>
      <Button type="button" onClick={apply}>{count}</Button></div>
  </dialog>;
}
