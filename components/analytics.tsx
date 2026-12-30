"use client";
import {useEffect,useState,useSyncExternalStore} from "react";
import {usePathname} from "next/navigation";
import {analyticsChoice,analyticsProduction,analyticsSurface,initializeAnalytics,setAnalyticsChoice,subscribeAnalytics,analyticsStart,trackAnalytics} from "../lib/analytics";

export function AnalyticsRuntime(){
  const path=usePathname();
  useEffect(()=>{analyticsSurface(path);},[path]);
  useEffect(()=>{
    const click=(event:MouseEvent)=>{
      const target=event.target instanceof Element?event.target.closest("[data-pos-analytics]"):null;
      switch(target?.getAttribute("data-pos-analytics")){
        case "lp-start": analyticsStart();break;
        case "lp-manual": trackAnalytics("lp_manual_open");break;
        case "lp-video": trackAnalytics("lp_video_open");break;
      }
    };
    document.addEventListener("click",click,true);return()=>document.removeEventListener("click",click,true);
  },[]);
  return null;
}
const subscribeHost=()=>()=>{};
export function AnalyticsConsent({landing=false}:{landing?:boolean}){
  const choice=useSyncExternalStore(subscribeAnalytics,analyticsChoice,()=>"" as const);
  const [expanded,setExpanded]=useState(false);
  const available=useSyncExternalStore(subscribeHost,analyticsProduction,()=>false);
  useEffect(()=>{initializeAnalytics();},[]);
  if(!available)return null;
  const show=expanded||!choice;
  return <section className={"analytics-consent"+(landing?" analytics-consent-lp":"")} aria-label="利用状況の計測">
    <div className="analytics-consent-heading">
      <b>利用状況の計測（任意）</b>
      {choice&&<button type="button" className="analytics-consent-toggle" aria-expanded={show} onClick={()=>setExpanded(!expanded)}>{choice==="allow"?"許可中":"許可していません"} · 変更</button>}
    </div>
    {show&&<>
      <p>サービス改善のため、Google Analyticsに画面・機能の利用状況と計測用の識別子、端末・通信情報（IPアドレスなど）を送信します。商品・店舗・売上・入力内容は送信しません。許可しなくてもすべての機能を利用できます。</p>
      <div className="analytics-consent-actions"><button type="button" className="outlineBtn" onClick={()=>{setAnalyticsChoice("deny");setExpanded(false);}}>許可しない</button><button type="button" className="outlineBtn" onClick={()=>{setAnalyticsChoice("allow");setExpanded(false);}}>許可する</button></div>
      <small>設定・紹介ページからいつでも変更できます。<a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Googleのプライバシーポリシー</a></small>
    </>}
  </section>;
}
