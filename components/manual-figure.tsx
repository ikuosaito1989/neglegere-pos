"use client";
import {slideDetailDialog} from "../lib/detail-transition";
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from "react";
import {createPortal} from "react-dom";
import {ArrowLeft,Maximize2} from "lucide-react";
import {SkeletonBlock,SkeletonImage} from "./skeleton";
import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {bundledManualFigureSource,cachedManualFigure,manualFigure,type ManualFigureData} from "../lib/manual-figures";
import {native} from "../lib/platform";

function subscribeOnline(fn:()=>void){
  window.addEventListener("online",fn);window.addEventListener("offline",fn);
  return()=>{window.removeEventListener("online",fn);window.removeEventListener("offline",fn);};
}
function online(){return navigator.onLine;}
function serverOnline(){return true;}
type Cached={key:string;url?:string};
function useFigureSource(figure:ManualFigureData,localOnly:boolean,visible:boolean){
  const connected=useSyncExternalStore(subscribeOnline,online,serverOnline);
  const cacheOnly=!native&&(localOnly||!connected);
  const key=figure.articleId+":"+figure.src;
  const [cached,setCached]=useState<Cached>();
  useEffect(()=>{
    if(!cacheOnly||!visible)return;
    let active=true,objectURL:string|undefined,sequence=0;
    async function read(){
      const n=++sequence;
      const data=await cachedManualFigure(figure);
      if(!active||n!==sequence)return;
      if(data){
        try{
          const next=URL.createObjectURL(data);
          if(objectURL)URL.revokeObjectURL(objectURL);
          objectURL=next;
          setCached({key,url:objectURL});
        }catch{if(!objectURL)setCached({key});}
      }else if(!objectURL)setCached({key});
    }
    void read();
    // A local answer may be restored during the first SW installation.
    // Re-check only its cache on activation; never request the screenshot.
    const changed=()=>{if(active&&!objectURL)void read();};
    let sw:ServiceWorkerContainer|undefined;
    try{sw=navigator.serviceWorker;}catch{/* Unsupported/restricted storage: keep the text fallback. */}
    sw?.addEventListener("controllerchange",changed);
    void sw?.ready.then(changed).catch(()=>undefined);
    return()=>{active=false;sw?.removeEventListener("controllerchange",changed);if(objectURL)URL.revokeObjectURL(objectURL);};
  },[cacheOnly,key,figure,visible]);
  if(!cacheOnly)return {src:bundledManualFigureSource(figure),loading:false};
  if(cached?.key!==key)return {loading:true};
  return {src:cached.url,loading:false};
}

function ImageDialog({figure,src,close}:{figure:ManualFigureData;src:string;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const back=useRef<HTMLButtonElement>(null);
  const [failed,setFailed]=useState(false);
  useSurfaceBackSwipe(true,()=>dialog.current);
  useLayoutEffect(()=>{
    const d=dialog.current;if(!d)return;
    const focus=document.activeElement instanceof HTMLElement?document.activeElement:null;
    d.showModal();back.current?.focus({preventScroll:true});
    return()=>{if(d.open)d.close();if(focus?.isConnected)focus.focus({preventScroll:true});};
  },[]);
  const dismiss=()=>{const node=dialog.current;if(node?.open)slideDetailDialog(node,"back",close);};
  return createPortal(<dialog ref={dialog} className="manual-image-dialog" aria-label="操作画面の拡大表示"
    onCancel={e=>{e.preventDefault();e.stopPropagation();dismiss();}}>
    <div className="manual-image-toolbar" role="group" aria-label="画像の操作">
      <button type="button" className="icon-btn manual-image-back" aria-label="画像を閉じる" data-back="" ref={back} onClick={dismiss}><ArrowLeft size={24} aria-hidden="true"/></button>
      <strong>画面例</strong>
    </div>
    <div className="manual-image-full">
      {!failed&&<SkeletonImage src={src} alt={figure.alt} width={figure.width} height={figure.height} onError={()=>setFailed(true)}/>}
      {failed&&<p role="status">画像を表示できません。元の手順をご確認ください。</p>}
    </div>
    <p className="manual-image-caption">{figure.title}・手順{figure.step}<br/>{figure.alt}</p>
  </dialog>,document.body);
}

function Figure({figure,localOnly,chat}:{figure:ManualFigureData;localOnly:boolean;chat:boolean}){
  const figureRef=useRef<HTMLElement>(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if(visible)return;
    if(typeof IntersectionObserver==="undefined"){queueMicrotask(()=>setVisible(true));return;}
    const node=figureRef.current;if(!node)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"300px"});
    observer.observe(node);return()=>observer.disconnect();
  },[visible]);
  const {src,loading}=useFigureSource(figure,localOnly,visible);
  const [opened,setOpened]=useState(false);
  const [error,setError]=useState<string>();
  const unavailable=(!src&&!loading)||!!src&&error===src;
  // The manual page is a reading surface, but a chat screenshot is an
  // expandable thumbnail. Reserve its complete ratio at a smaller height
  // so a short answer and its screenshot do not need separate scrolling.
  const maxHeight=chat?16:24;
  const width=`min(100%, ${figure.width}px, ${maxHeight*figure.width/figure.height}rem)`;
  return <figure ref={figureRef} className={"manual-figure "+(chat?"manual-figure-chat":"")} data-manual-article={figure.articleId} data-manual-step={figure.step}>
    <div className="manual-figure-media" style={{width,aspectRatio:`${figure.width} / ${figure.height}`}} data-unavailable={unavailable?"":undefined}>
      {src&&<SkeletonImage src={src} alt={figure.alt} loading="lazy" width={figure.width} height={figure.height}
        style={{width:"100%",height:"auto",aspectRatio:`${figure.width} / ${figure.height}`}} onError={()=>setError(src)}/>}
      {loading&&<SkeletonBlock className="manual-figure-skeleton"/>}
      {unavailable?<span className="manual-figure-unavailable" role="status">画像を表示できません。手順の説明をご確認ください。</span>:
        src&&<button className="manual-figure-open" type="button" aria-label={figure.alt+"を拡大"} aria-haspopup="dialog" onClick={()=>setOpened(true)}>
          <span><Maximize2 size={16} aria-hidden="true"/>拡大</span>
        </button>}
    </div>
    <figcaption>{chat?`画面例・手順${figure.step}：`:"画面例 · "}{figure.alt}</figcaption>
    {opened&&src&&!unavailable&&<ImageDialog figure={figure} src={src} close={()=>setOpened(false)}/>}
  </figure>;
}
export function ManualFigure({articleId,localOnly=false,chat=false}:{articleId:unknown;localOnly?:boolean;chat?:boolean}){
  // Stable source identity prevents repeated blob/cache work during chat typing.
  const figure=useMemo(()=>manualFigure(articleId),[articleId]);
  return figure?<Figure key={figure.articleId} figure={figure} localOnly={localOnly} chat={chat}/>:null;
}
