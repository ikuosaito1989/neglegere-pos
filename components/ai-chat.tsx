"use client";
import { useCallback,useState } from "react";
import HelpChat from "./help-chat";
import { LocalRuriChat } from "./local-ruri-chat";
import type { ChatModel } from "./ai-chat-model";
import "../app/help/help.css";
import "../app/local-ai/local-ai.css";

// Only the selected engine is mounted. A model change starts a fresh chat;
// prior questions and replies never become the other engine's context.
export default function AiChat({active=true,onClose,initialModel="luna"}:{active?:boolean;onClose?:()=>void;initialModel?:ChatModel}) {
  const [model,setModel]=useState<ChatModel>(initialModel);
  const [fresh,setFresh]=useState(false);
  const [openHistory,setOpenHistory]=useState(false);
  const choose=useCallback((next:ChatModel,history=false)=>{
    setFresh(true);setOpenHistory(history);setModel(next);
  },[]);
  const consumeHistory=useCallback(()=>setOpenHistory(false),[]);
  const props={active,onClose,onModel:choose,openHistory,consumeHistory};
  return model==="local"?<LocalRuriChat {...props}/>:<HelpChat {...props} startFresh={fresh}/>;
}
