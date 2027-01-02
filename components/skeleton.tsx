"use client";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";

/** Inert layout-only placeholder; the surrounding status is announced once. */
export function SkeletonBlock({ className = "", ...props }: Omit<ComponentProps<"span">, "children">) {
  return <span {...props} className={"pos-skeleton " + className} aria-hidden="true"/>;
}
export function SkeletonRows({ label, rows=3, thumbnails=false, className="" }: {label:string;rows?:number;thumbnails?:boolean;className?:string}) {
  return <div className={"pos-skeleton-rows "+className} role="status" aria-label={label} aria-busy="true" data-skeleton-region="">
    {Array.from({length:rows},(_,i)=><div className="pos-skeleton-row" key={i} aria-hidden="true">
      {thumbnails&&<SkeletonBlock className="pos-skeleton-thumb"/>}
      <div className="pos-skeleton-lines"><SkeletonBlock className="pos-skeleton-line"/><SkeletonBlock className="pos-skeleton-line pos-skeleton-line-short"/></div>
    </div>)}
  </div>;
}
// Existing DOM hierarchy and sizing are preserved, including print and QR
// images. Reset state for each source; never let a late old load remove the
// new skeleton. A cached complete image is resolved before paint.
type ImageProps = Omit<ComponentProps<"img">,"src"> & {src:string};
export function SkeletonImage(props:ImageProps){
  return <LoadingImage key={props.src} {...props}/>;
}
function LoadingImage({onLoad,onError,src,alt="",...props}:ImageProps){
  const ref=useRef<HTMLImageElement>(null);
  const [state,setState]=useState<"loading"|"ready"|"error">("loading");
  useLayoutEffect(()=>{
    const node=ref.current;
    if(node?.complete&&node.getAttribute("src"))setState(node.naturalWidth>0?"ready":"error");
  },[]);
  return <img {...props} alt={alt} ref={ref} src={src} data-skeleton-image={state} aria-busy={state==="loading"||undefined}
    onLoad={event=>{setState("ready");onLoad?.(event);}}
    onError={event=>{setState("error");onError?.(event);}}/>;
}
