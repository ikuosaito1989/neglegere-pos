"use client";
import {useEffect,useRef,useState} from "react";
import {FirstGuideDialog} from "./first-guide";
import {claimGuide,firstGuideKey,guidePending,type FirstGuideScope} from "../lib/first-guide-state";
import {currentShopId,shopGeneration,localShops} from "../lib/shops";
import {confirmedRoleKey,remoteId,scopeBlockedKey,useShared} from "../lib/shared";
import {sessionHash} from "../lib/shared-offline";
import {logoutBlocked} from "../lib/logout-state";
import {hasUnsavedDrafts} from "../lib/unsaved-drafts";
import {useLoading} from "../lib/loading";
import {native} from "../lib/platform";
import {useNavigationPreparation} from "../lib/navigation-preparation";

type Candidate={scope:FirstGuideScope;token?:string};
function currentCandidate():Candidate|undefined{
  try{
    if(logoutBlocked())return;
    const selected=localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote");
    if(remoteId){
      const state=useShared.getState(),token=localStorage.getItem("pos.session"),witness=localStorage.getItem(confirmedRoleKey());
      if(selected!==remoteId||!token||state.active?.id!==remoteId||state.active.role!=="owner"||!state.account?.owner||
        !state.account.stores.some(s=>s.id===remoteId&&s.role==="owner")||state.offline||state.error||
        localStorage.getItem(scopeBlockedKey())||(witness&&witness!=="owner"))return;
      return {scope:{kind:"shared",id:remoteId},token};
    }
    if(selected||!localShops().some(shop=>shop.id===currentShopId))return;
    const registry=JSON.parse(localStorage.getItem("neglegere-pos:registry")??"null");
    if((registry?.generation??undefined)!==shopGeneration)return;
    const activeKey="neglegere-pos:active"+(shopGeneration?":"+shopGeneration:"");
    // An explicitly created shop gets a selection key. No guide on the
    // original implicit/default shop or a different tab's store selection.
    if(localStorage.getItem(activeKey)!==currentShopId)return;
    return {scope:{kind:"local",id:currentShopId,generation:shopGeneration}};
  }catch{return;}
}
function sameCandidate(candidate:Candidate){const current=currentCandidate();return !!current&&firstGuideKey(current.scope)===firstGuideKey(candidate.scope)&&current.token===candidate.token;}
function noCompetingOperation(){
  const state=useShared.getState();
  if(remoteId&&(state.refreshing||state.syncingInitial||state.syncError))return false;
  return !document.hidden&&!document.querySelector("dialog[open]")&&!hasUnsavedDrafts()&&!useLoading.getState().operations.length&&!useNavigationPreparation.getState().visible&&!history.state?.posManual&&!history.state?.posAiHelp;}

/** Only the creation device has a pending marker. Synchronization, invitation,
 * app update and ordinary opening/switching of an old shop cannot manufacture it. */
export function AutomaticFirstGuide({ready,authorized,waitingForRegister=false}:{ready:boolean;authorized:boolean;waitingForRegister?:boolean}){
  const [opened,setOpened]=useState(false),claimed=useRef<Candidate|undefined>(undefined);
  // A native clean install explicitly marks the original local shop before
  // mounting POS. Its fixed help artwork does not need ranking/cart reads.
  // The effect checks the actual pending marker and authorization below.
  // Other stores and Web keep their existing register-readiness condition.
  const nativeInitial=!!native&&!remoteId&&currentShopId==="default"&&!shopGeneration;
  const readyForGuide=ready&&(!waitingForRegister||nativeInitial);
  useEffect(()=>{
    if(!readyForGuide||opened)return;
    const candidate=currentCandidate();if(!candidate||!guidePending(localStorage,candidate.scope))return;
    let cancelled=false,running=false,finished=false;
    let creatorHash:Promise<string>|undefined;
    async function attempt(){
      if(cancelled||running||finished||!noCompetingOperation()||!sameCandidate(candidate!))return;
      running=true;
      try{
        const hash=candidate!.token?await (creatorHash??=sessionHash(candidate!.token)):undefined;
        const apply=()=>{
          if(cancelled||!noCompetingOperation()||!sameCandidate(candidate!))return;
          // A wrong actor or already consumed marker is terminal for this
          // candidate. Do not re-hash on every subsequent DOM mutation.
          finished=true;
          if(claimGuide(localStorage,candidate!.scope,hash)){
            claimed.current=candidate;setOpened(true);
          }
        };
        // No queue waiting for a lock. Other tabs can claim normally, and
        // lack of a Web Locks implementation never blocks the business UI.
        if(navigator.locks)await navigator.locks.request("pos-first-guide:"+firstGuideKey(candidate!.scope),{ifAvailable:true},lock=>{if(lock)apply();});
        else apply();
      }catch{finished=true;/* Optional guide must never interfere with checkout or store sync. */}
      finally{running=false;}
    }
    const observer=new MutationObserver(()=>{void attempt();});
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["open"]});
    const resume=()=>{void attempt();};
    document.addEventListener("visibilitychange",resume);window.addEventListener("focus",resume);window.addEventListener("storage",resume);document.addEventListener("focusout",resume);
    queueMicrotask(resume);
    return()=>{cancelled=true;observer.disconnect();document.removeEventListener("visibilitychange",resume);window.removeEventListener("focus",resume);window.removeEventListener("storage",resume);document.removeEventListener("focusout",resume);};
  },[readyForGuide,opened]);
  useEffect(()=>{
    if(!opened)return;
    const closeIfChanged=()=>{const previous=claimed.current;if(!authorized||!previous||!sameCandidate(previous))setOpened(false);};
    window.addEventListener("storage",closeIfChanged);queueMicrotask(closeIfChanged);
    return()=>window.removeEventListener("storage",closeIfChanged);
  },[authorized,opened]);
  return opened&&authorized?<FirstGuideDialog onDismiss={()=>setOpened(false)}/>:null;
}
