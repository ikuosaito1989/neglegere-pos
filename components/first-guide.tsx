"use client";
import {dismissCenteredDialog} from "../lib/dialog-dismiss";
import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {GuideArt} from "./guide-art";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {Package,Barcode,ScanLine,ChartNoAxesColumn,Settings,ChevronLeft,ChevronRight} from "lucide-react";
import {Button} from "./button";
import "./first-guide.css";

const slides=[
  {tab:"商品",Icon:Package,art:"product",alt:"焼き菓子を300円で登録するイラスト（例）",title:"売りたい商品を登録しよう",description:"商品名と価格を登録するだけ。写真・在庫・カテゴリーも必要に応じて設定できます。"},
  {tab:"バーコード",Icon:Barcode,art:"label",alt:"値札とプリンターのイラスト（例）",title:"値札やQRコードを作る",description:"登録した商品から値札を作成。必要に応じて印刷します。市販のバーコードを登録した商品は印刷不要です。"},
  {tab:"レジ",Icon:ScanLine,art:"register",alt:"スマホでQRコードを読み取って300円を会計するイラスト（例）",title:"ピッと読み取って会計",description:"商品のQR・バーコードをスキャン。商品一覧からの追加もできます。金額を確認して会計を完了します。"},
  {tab:"売上",Icon:ChartNoAxesColumn,art:"sales",alt:"売上金額と棒グラフのイラスト（例）",title:"売上がひと目でわかる",description:"会計した内容は売上履歴に記録されます。日別や商品別の集計をグラフで確認し、帳票も出力できます。"},
  {tab:"設定",Icon:Settings,art:"settings",alt:"共有店舗の同期済みデータを別のスマホで使うイラスト",title:"自分のお店に合わせて設定",description:"決済方法・店舗情報・スタッフ招待を設定。共有店舗なら同期済みデータを別端末でも利用できます。"},
] as const;

/** A native modal, not a new store screen. Slides contain only fixed help
 * artwork/text and never read, generate, or update a product or transaction. */
export function FirstGuideDialog({onDismiss}:{onDismiss:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null),content=useRef<HTMLDivElement>(null),forward=useRef<HTMLButtonElement>(null);
  const dismissRef=useRef(onDismiss),dismissed=useRef(false);
  const [step,setStep]=useState(0);
  useSurfaceBackSwipe(step>0,()=>dialog.current);const title=useId(),description=useId();
  const drag=useRef<{id:number;x:number;y:number}|null>(null);
  const slide=slides[step],last=step===slides.length-1,Icon=slide.Icon;
  useEffect(()=>{dismissRef.current=onDismiss;},[onDismiss]);
  useEffect(()=>{
    const node=dialog.current;if(!node)return;
    try{if(!node.open)node.showModal();heading.current?.focus({preventScroll:true});}
    catch{queueMicrotask(()=>dismissRef.current());}
    return()=>{if(node.open)node.close();};
  },[]);
  function dismiss(){if(dismissed.current)return;dismissed.current=true;const modal=dialog.current;if(!modal?.open){onDismiss();return;}dismissCenteredDialog(modal,()=>{modal.close();dismissRef.current();});}
  function move(delta:number){
    const next=step+delta;if(next<0||next>=slides.length)return;
    // At page one the Back control is removed. Move focus before that
    // removal (Safari may otherwise send later arrow keys to the page).
    if(next===0||!dialog.current?.contains(document.activeElement))forward.current?.focus({preventScroll:true});
    setStep(next);content.current?.scrollTo({top:0,behavior:"instant"});
  }
  function keys(event:KeyboardEvent<HTMLDialogElement>){
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();dismiss();return;}
    if(event.key==="ArrowRight"){event.preventDefault();move(1);}
    if(event.key==="ArrowLeft"){event.preventDefault();move(-1);}
  }
  function pointerDown(event:PointerEvent<HTMLDivElement>){
    if(event.pointerType!=="touch"||!event.isPrimary)return;
    drag.current={id:event.pointerId,x:event.clientX,y:event.clientY};
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{}
  }
  function pointerUp(event:PointerEvent<HTMLDivElement>){
    const start=drag.current;drag.current=null;
    if(!start||start.id!==event.pointerId)return;
    const dx=event.clientX-start.x,dy=event.clientY-start.y;
    if(Math.abs(dx)>=55&&Math.abs(dy)<Math.abs(dx)*.5)move(dx<0?1:-1);
  }
  return <dialog className="first-guide-dialog" ref={dialog} aria-label="はじめてガイド" aria-describedby={description} onKeyDown={keys}
    onCancel={event=>{if(event.target!==event.currentTarget)return;event.preventDefault();event.stopPropagation();dismiss();}}>
    <div className="first-guide-top">
      <strong>はじめてガイド</strong><span aria-live="polite" aria-label={`${step+1} / ${slides.length} ページ`}>{step+1} / {slides.length}</span>
      <Button type="button" variant="ghost" onClick={dismiss} className="first-guide-skip">スキップ</Button>
    </div>
    <div className="first-guide-progress" role="progressbar" aria-label="ガイドの進捗" aria-valuemin={1} aria-valuemax={slides.length} aria-valuenow={step+1}><span style={{width:`${(step+1)*100/slides.length}%`}}/></div>
    <div className="first-guide-content" ref={content}>
      <div className="first-guide-art" onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={()=>{drag.current=null;}}>
        {/* The approved vector artwork is a fixed, local illustration. */}
        <GuideArt name={`first-guide/${slide.art}` as Parameters<typeof GuideArt>[0]["name"]} alt={slide.alt} draggable={false}/>
      </div>
      <h2 id={title} ref={heading} tabIndex={-1} aria-live="polite">{slide.title}</h2>
      <p id={description}>{slide.description}</p>
      <div className="first-guide-hint"><Icon size={18} aria-hidden="true"/><span>下の「{slide.tab}」タブで操作できます</span></div>
    </div>
    <div className="first-guide-controls">
      {step>0&&<Button type="button" variant="outline" data-guide-back data-back="screen" onClick={()=>move(-1)}><ChevronLeft size={16} aria-hidden="true"/>戻る</Button>}
      <Button ref={forward} type="button" onClick={()=>last?dismiss():move(1)}>{last?"はじめる":<>次へ<ChevronRight size={17} aria-hidden="true"/></>}</Button>
    </div>
  </dialog>;
}
