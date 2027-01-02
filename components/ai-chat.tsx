"use client";
import {usePosMotionPresentation} from "./pos-motion-presentation";
import { useCallback,useEffect,useRef,useState } from "react";
import HelpChat,{requestCloudHelp} from "./help-chat";
import { LocalRuriChat } from "./local-ruri-chat";
import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {findBackControl} from "../lib/back-gesture";
import type { ChatModel } from "./ai-chat-model";
import "../app/help/help.css";
import "../app/local-ai/local-ai.css";

// Only the selected engine is mounted. A model change starts a fresh chat;
// prior questions and replies never become the other engine's context.
export default function AiChat({active=true,onClose,initialModel="luna"}:{active?:boolean;onClose?:()=>void;initialModel?:ChatModel}) {
  usePosMotionPresentation();
  useSurfaceBackSwipe(active,()=>document.querySelector<HTMLElement>(".help-chat[data-active]"),
    surface=>findBackControl(surface,'header > [aria-label="「ぽす」へ戻る"]'),true);
  const [model,setModel]=useState<ChatModel>(initialModel);
  const [fresh,setFresh]=useState(false);
  const [openHistory,setOpenHistory]=useState(false);
  const [remaining,setRemaining]=useState<number|null>(null);
  const quota=useRef<number|null>(null);
  const reportCloudQuota=useCallback((value:number|null)=>{quota.current=value;setRemaining(value);},[]);
  // When local mode is selected, status checks alone can refresh a known
  // cloud limit. Never send local questions, answers, or store contents.
  useEffect(()=>{
    if(!active||model!=="local")return;
    let generation=0,stopped=false,inFlight=false;
    async function check(){
      if(stopped||inFlight||document.hidden||!navigator.onLine)return;
      inFlight=true;const n=++generation;
      try{
        const r=await requestCloudHelp({check:true});
        const data=r.ok?await r.json():null;
        if(!stopped&&n===generation){
          if(Number.isSafeInteger(data?.remaining)&&data.remaining>=0)reportCloudQuota(data.remaining);
          else if(r.status===401||r.status===403)reportCloudQuota(null);
        }
      }catch{/* A network failure is not proof that the limit has reset. */}
      finally{inFlight=false;}
    }
    const refresh=()=>{void check();};
    const storage=(e:StorageEvent)=>{
      if(!e.key||["pos.remote","pos.session"].includes(e.key)){
        generation++;reportCloudQuota(null);refresh();
      }
    };
    if(quota.current===null||quota.current===0)refresh();
    const timer=setInterval(()=>{if(quota.current===0)refresh();},60000);
    window.addEventListener("online",refresh);window.addEventListener("focus",refresh);
    window.addEventListener("storage",storage);document.addEventListener("visibilitychange",refresh);
    return()=>{stopped=true;generation++;clearInterval(timer);window.removeEventListener("online",refresh);window.removeEventListener("focus",refresh);window.removeEventListener("storage",storage);document.removeEventListener("visibilitychange",refresh);};
  },[active,model,reportCloudQuota]);
  const choose=useCallback((next:ChatModel,history=false)=>{
    if(next==="luna"&&quota.current===0&&!history)return;
    setFresh(true);setOpenHistory(history);setModel(next);
  },[]);
  const consumeHistory=useCallback(()=>setOpenHistory(false),[]);
  const props={active,onClose,onModel:choose,openHistory,consumeHistory,cloudExhausted:remaining===0,reportCloudQuota};
  return model==="local"?<LocalRuriChat {...props}/>:<HelpChat {...props} startFresh={fresh}/>;
}
