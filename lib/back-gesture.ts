import { native } from "./platform";

type StartOptions = {edgeOnly?:boolean;allowLinks?:boolean;physicalTarget?:boolean};
export function topOpenDialog(){
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).findLast(d=>d.getClientRects().length>0);
}
export function activeBackSurface(surface:HTMLElement){
  if(!surface.isConnected||!surface.getClientRects().length||surface.closest("[inert]"))return false;
  const dialog=topOpenDialog();
  return !dialog||dialog===surface||dialog.contains(surface);
}
export function findBackControl(surface:HTMLElement, selector="button[data-back]"){
  const top=topOpenDialog();
  const visible=(b:HTMLElement)=>b.getClientRects().length>0&&getComputedStyle(b).visibility!=="hidden"&&(!top||top.contains(b));
  return Array.from(surface.querySelectorAll<HTMLElement>('[data-search-focus] button[aria-label="検索を閉じる"]')).findLast(visible)
    ??Array.from(surface.querySelectorAll<HTMLElement>(selector)).findLast(visible);
}
export function backControlEnabled(control:HTMLElement){
  return control.isConnected&&!control.matches(":disabled,[aria-disabled=true]")&&!control.closest("[inert]");
}
export function canStartBackGesture(surface:HTMLElement,target:Element,clientX:number,clientY:number,options:StartOptions={}){
  if(!activeBackSurface(surface)||!surface.contains(target)||window.getSelection()?.toString())return false;
  const hit=options.physicalTarget?document.elementFromPoint(clientX,clientY):target;
  if(!hit||!surface.contains(hit)||hit.closest("[inert]"))return false;
  const dialog=hit.closest("dialog[open]");
  if(dialog&&dialog!==surface&&!dialog.contains(surface))return false;
  const {left,width}=surface.getBoundingClientRect();
  const x=clientX-left;
  const installed=document.documentElement.hasAttribute("data-ios-standalone");
  if(x<0||(!native&&!installed&&x<32)||x>(options.edgeOnly?Math.min(52,width*.15):width*.42))return false;
  if(hit.closest("input,textarea,select,label,summary,[contenteditable],.product-swipe-row,.print-zoom-stage,.first-guide-art,[data-back-swipe-ignore]"))return false;
  if(!options.allowLinks&&hit.closest("a"))return false;
  // Native edge swipes may start over a button, but never over editors.
  if(!(native&&x<32&&!options.edgeOnly)&&hit.closest("button,[role=button]"))return false;
  // A horizontal table/carousel owns its own gesture even in the left zone.
  for(let node:Element|null=hit;node&&node!==surface;node=node.parentElement){
    if(node.scrollWidth>node.clientWidth+2&&/auto|scroll/.test(getComputedStyle(node).overflowX))return false;
  }
  return true;
}
export function backDirection(dx:number,dy:number):"pending"|"reject"|"right"{
  if(Math.max(Math.abs(dx),Math.abs(dy))<8)return "pending";
  return dx>0&&Math.abs(dy)<=dx*.55?"right":"reject";
}
export function completedBackGesture(dx:number,dy:number,elapsed:number,width:number){
  const fast=dx>=48&&dx>=elapsed*.45;
  return(fast||dx>=Math.min(120,width*.3))&&Math.abs(dy)<=dx*.45;
}
