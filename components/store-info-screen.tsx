"use client";
import { publicErrorMessage, reportPublicError } from "../lib/public-error";
import { isNavigationInterruption } from "../lib/page-lifecycle";
import {useUnsavedGuard} from "./unsaved-guard";
import { RequiredMark, RequiredLegend } from "./required-field";
import { useEffect,useRef,useState } from "react";
import { Search,CheckCircle2 } from "lucide-react";
import { BackHeading } from "./back-heading";
import { Button } from "./button";
import { addressPrefectures,addressMunicipalities,lookupPostalAddress,normalizePostalCode,type AddressChoice,type PrefectureChoice,type MunicipalityChoice } from "../lib/store-address";
import { emptyStoreProfile,type StoreProfile,type StoreProfileRecord } from "../lib/store-profile-model";
import { captureStoreInfoScope,readStoreInfo,saveStoreInfo,storeInfoScopeCurrent,type StoreInfoScope } from "../lib/store-info";
import { fail,notify } from "../lib/store";
import { startLoading } from "../lib/loading";

export type PreparedStoreInfo={scope:StoreInfoScope;record:StoreProfileRecord};
export async function prepareStoreInfo():Promise<PreparedStoreInfo>{
  const scope=captureStoreInfoScope();
  if(scope.store!==null&&scope.role!=="owner")throw Error("管理者のみ編集できます");
  return {scope,record:await readStoreInfo(scope)};
}
export function StoreInfoScreen({onBack,prepared}:{onBack:()=>void;prepared?:PreparedStoreInfo}){
  const [initial,setInitial]=useState<StoreProfileRecord|undefined>(prepared?.record);
  const [scope,setScope]=useState<StoreInfoScope|undefined>(prepared?.scope);
  const [name,setName]=useState(prepared?.record.name??"");
  const [fields,setFields]=useState<StoreProfile>(prepared?.record.profile??emptyStoreProfile);
  const [busy,setBusy]=useState(false);
  useUnsavedGuard(()=>initial&&JSON.stringify([name,fields])!==JSON.stringify([initial.name,initial.profile])?JSON.stringify([name,fields]):undefined);
  const [error,setError]=useState("");
  const [prefectures,setPrefectures]=useState<PrefectureChoice[]>([]);
  const [cityData,setCityData]=useState<{code:string;list:MunicipalityChoice[]}>();
  const [prefManual,setPrefManual]=useState(false);
  const [cityManual,setCityManual]=useState(false);
  const [searching,setSearching]=useState(false);
  const [postalNotice,setPostalNotice]=useState("");
  const [choices,setChoices]=useState<AddressChoice[]>([]);
  const searchRef=useRef<AbortController|undefined>(undefined);
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    let live=true;
    if(!prepared)try{
      const selected=captureStoreInfoScope();
      if(selected.store!==null&&selected.role!=="owner")throw Error("管理者のみ編集できます");
      void readStoreInfo(selected).then(record=>{
        if(!live||!storeInfoScopeCurrent(selected))return;
        setScope(selected);setInitial(record);setName(record.name);setFields(record.profile);
      }).catch(e=>{if(isNavigationInterruption(e))return;reportPublicError(e);if(live)setError(publicErrorMessage(e,"店舗情報を取得できません"));});
    }catch(e){if(isNavigationInterruption(e))return;reportPublicError(e);queueMicrotask(()=>{if(live)setError(publicErrorMessage(e,"店舗情報を取得できません"));});}
    const ctl=new AbortController();
    void addressPrefectures(ctl.signal).then(result=>{if(live)setPrefectures(result);}).catch(()=>undefined);
    return()=>{live=false;alive.current=false;ctl.abort();searchRef.current?.abort();};
  },[prepared]);
  const prefCode=prefectures.find(x=>x.name===fields.prefecture)?.code;
  useEffect(()=>{
    const controller=new AbortController();
    if(!prefCode)return()=>controller.abort();
    void addressMunicipalities(prefCode,controller.signal).then(list=>{
      if(!controller.signal.aborted)setCityData({code:prefCode,list});
    }).catch(()=>undefined);
    return()=>controller.abort();
  },[prefCode]);
  const cities=cityData&&cityData.code===prefCode?cityData.list:[];
  function edit<K extends keyof StoreProfile>(key:K,value:StoreProfile[K]){
    if(key==="postalCode"){searchRef.current?.abort();setSearching(false);setChoices([]);setPostalNotice("");}
    setFields(prev=>({...prev,[key]:value}));
  }
  function applyAddress(choice:AddressChoice){
    setFields(prev=>({...prev,prefecture:choice.prefecture,municipality:choice.municipality,townAddress:choice.town}));
    setPrefManual(false);setCityManual(false);setChoices([]);setPostalNotice("郵便番号から住所が見つかりました");
  }
  async function search(){
    const code=normalizePostalCode(fields.postalCode);
    if(!/^\d{7}$/.test(code)){setPostalNotice("郵便番号を7桁入力してください");return;}
    searchRef.current?.abort();
    const controller=new AbortController();searchRef.current=controller;
    setSearching(true);setChoices([]);setPostalNotice("");
    try{
      const result=await lookupPostalAddress(code,controller.signal);
      if(controller.signal.aborted||!alive.current)return;
      if(!result.length)setPostalNotice("住所が見つかりません。手入力してください");
      else if(result.length===1)applyAddress(result[0]);
      else{setChoices(result);setPostalNotice("候補から住所を選択してください");}
    }catch{
      if(!controller.signal.aborted&&alive.current)setPostalNotice("住所検索を利用できません。手入力できます");
    }finally{if(!controller.signal.aborted&&alive.current)setSearching(false);}
  }
  async function save(){
    if(!initial||!scope||busy)return;
    setBusy(true);setError("");
    const stop=startLoading("店舗情報を保存中…");
    try{
      await saveStoreInfo(scope,initial,name,{...fields,postalCode:normalizePostalCode(fields.postalCode),registration:fields.registration.normalize("NFKC").toUpperCase()});
      if(alive.current){notify("店舗情報を保存しました");onBack();}
    }catch(e){
      if(alive.current&&!isNavigationInterruption(e)){setError(publicErrorMessage(e,"店舗情報を保存できません"));fail(e);}
    }finally{stop();if(alive.current)setBusy(false);}
  }
  return <section className="stack store-info-screen">
    <BackHeading title="店舗情報" onBack={onBack} disabled={busy}/>
    <p>店舗の基本情報を登録できます。設定した情報は領収書の発行にも使用します。</p>
    {!initial?<p role={error?"alert":"status"}>{error||"店舗情報を読み込み中…"}</p>:<form className="stack" onSubmit={e=>{e.preventDefault();void save();}}>
      <RequiredLegend/><label>店舗名 <RequiredMark/><input required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
      <div className="stack"><label htmlFor="store-postcode">郵便番号</label><div className="store-postcode-row"><input id="store-postcode" inputMode="numeric" maxLength={8} value={fields.postalCode} placeholder="225-0011" onChange={e=>edit("postalCode",e.target.value)}/><Button type="button" disabled={searching||busy||normalizePostalCode(fields.postalCode).length!==7} onClick={()=>void search()}><Search size={18}/>{searching?"検索中…":"住所を検索"}</Button></div></div>
      {postalNotice&&<small role="status" className={postalNotice.includes("見つかりました")?"store-address-success":""}>{postalNotice.includes("見つかりました")&&<CheckCircle2 size={15}/>} {postalNotice}</small>}
      {!!choices.length&&<fieldset className="store-address-candidates"><legend>住所候補</legend>{choices.map(choice=><Button key={JSON.stringify(choice)} type="button" variant="outline" onClick={()=>applyAddress(choice)}>{choice.prefecture+choice.municipality+choice.town}</Button>)}</fieldset>}
      <label>都道府県{!prefManual&&prefectures.length?<select value={fields.prefecture} onChange={e=>{if(e.target.value==="__manual"){setPrefManual(true);return;}setFields(p=>({...p,prefecture:e.target.value,municipality:""}));setCityManual(false);}}>
       <option value="">選択してください</option>{fields.prefecture&&!prefCode&&<option value={fields.prefecture}>{fields.prefecture}</option>}{prefectures.map(p=><option key={p.code} value={p.name}>{p.name}</option>)}<option value="__manual">手入力する</option>
      </select>:<input value={fields.prefecture} maxLength={20} placeholder="都道府県を入力" onChange={e=>edit("prefecture",e.target.value)}/>}</label>
      <label>市区町村{!cityManual&&cities.length?<select value={fields.municipality} onChange={e=>{if(e.target.value==="__manual"){setCityManual(true);return;}edit("municipality",e.target.value);}}>
       <option value="">選択してください</option>{fields.municipality&&!cities.some(c=>c.name===fields.municipality)&&<option value={fields.municipality}>{fields.municipality}</option>}{cities.map(c=><option key={c.code+"-"+c.name} value={c.name}>{c.name}</option>)}<option value="__manual">手入力する</option>
      </select>:<input value={fields.municipality} maxLength={60} placeholder="市区町村を入力" onChange={e=>edit("municipality",e.target.value)}/>}</label>
      <label>町名・番地<input value={fields.townAddress} maxLength={120} onChange={e=>edit("townAddress",e.target.value)}/></label>
      <label>建物名・部屋番号<input value={fields.building} maxLength={80} placeholder="入力する" onChange={e=>edit("building",e.target.value)}/></label>
      <label>電話番号<input type="tel" value={fields.phone} maxLength={40} placeholder="入力する" onChange={e=>edit("phone",e.target.value)}/></label>
      <details><summary>領収書の追加情報（登録番号など）</summary><label>登録番号<input value={fields.registration} maxLength={14} placeholder="Tから始まる13桁" onChange={e=>edit("registration",e.target.value)}/></label><small>登録番号だけで適格請求書の要件を満たすことを保証するものではありません。</small></details>
      {error&&<p role="alert">{error}</p>}
      <Button type="submit" disabled={busy||!name.trim()}>保存する</Button>
    </form>}
  </section>;
}
