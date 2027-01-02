"use client";
import {SkeletonRows} from "./skeleton";
import {shopNameLength,validShopName} from "../lib/shop-name";
import { publicErrorMessage, reportPublicError } from "../lib/public-error";
import { isNavigationInterruption } from "../lib/page-lifecycle";
import {useUnsavedGuard} from "./unsaved-guard";
import {RequiredMark, RequiredLegend, ActionReason} from "./required-field";
import { useEffect,useRef,useState } from "react";
import { Search,CheckCircle2 } from "lucide-react";
import { BackHeading } from "./back-heading";
import {confirmAction} from "./confirmation-dialog";
import { Button } from "./button";
import { addressPrefectures,addressMunicipalities,lookupPostalAddress,normalizePostalCode,type AddressChoice,type PrefectureChoice,type MunicipalityChoice } from "../lib/store-address";
import { emptyStoreProfile,type StoreProfile,type StoreProfileRecord } from "../lib/store-profile-model";
import { captureStoreInfoScope,readStoreInfo,saveStoreInfo,storeInfoScopeCurrent,pendingStoreInfo,confirmStoreInfo,inspectStoreInfoConflict,discardStoreInfoConflict,type StoreInfoScope } from "../lib/store-info";
import { fail,notify } from "../lib/store";
import {recoverOperation,requiresOperationRecovery} from "../lib/operation-recovery";
import {SettingsSaveUncertain,SettingsSaveConflict} from "../lib/pending-settings-save";
import { startLoading } from "../lib/loading";
import {detailTransition} from "../lib/detail-transition";

export type PreparedStoreInfo={scope:StoreInfoScope;record:StoreProfileRecord;pending:Awaited<ReturnType<typeof pendingStoreInfo>>};
export async function prepareStoreInfo():Promise<PreparedStoreInfo>{
  const scope=captureStoreInfoScope();
  if(scope.store!==null&&scope.role!=="owner")throw Error("管理者のみ編集できます");
  const [record,pending]=await Promise.all([readStoreInfo(scope),pendingStoreInfo(scope)]);
  return {scope,record,pending};
}
export function StoreInfoScreen({onBack,prepared}:{onBack:()=>void;prepared?:PreparedStoreInfo}){
  const [initial,setInitial]=useState<StoreProfileRecord|undefined>(prepared?.pending?.initial??prepared?.record);
  const [scope,setScope]=useState<StoreInfoScope|undefined>(prepared?.scope);
  const [name,setName]=useState(prepared?.pending?.name??prepared?.record.name??"");
  const [fields,setFields]=useState<StoreProfile>(prepared?.pending?.profile??prepared?.record.profile??emptyStoreProfile);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(Boolean(prepared?.pending));
  const [pendingLocked,setPendingLocked]=useState(Boolean(prepared?.pending));
  useUnsavedGuard(()=>!pendingLocked&&initial&&JSON.stringify([name,fields])!==JSON.stringify([initial.name,initial.profile])?JSON.stringify([name,fields]):undefined);
  const [error,setError]=useState(prepared?.pending?new SettingsSaveUncertain().message:"");
  const [conflict,setConflict]=useState<Awaited<ReturnType<typeof inspectStoreInfoConflict>>>();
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
      void readStoreInfo(selected).then(async record=>{
        const pending=await pendingStoreInfo(selected);
        if(!live||!storeInfoScopeCurrent(selected))return;
        setScope(selected);setInitial(pending?.initial??record);setName(pending?.name??record.name);setFields(pending?.profile??record.profile);
        if(pending){setPendingLocked(true);setUncertain(true);setError(new SettingsSaveUncertain().message);}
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
  async function checkResult(selected:StoreInfoScope){
    const result=await confirmStoreInfo(selected);
    if(!alive.current)return;
    if(result.saved){setConflict(undefined);setInitial(result.saved);setName(result.saved.name);setFields(result.saved.profile);setUncertain(false);setPendingLocked(false);setError("");notify("店舗情報を保存しました");}
    else{setConflict(undefined);setUncertain(false);setError("現在の店舗情報に変更は確認できません。入力内容を確認してから、同じ内容を保存できます。");}
  }
  function showPending(error:unknown,selected:StoreInfoScope){
    setUncertain(true);setPendingLocked(true);
    setError(publicErrorMessage(error,"店舗情報を保存できません"));
    if(error instanceof SettingsSaveConflict){
      void inspectStoreInfoConflict(selected).then(setConflict).catch(()=>undefined);
    }
    recoverOperation(error,async()=>{try{await checkResult(selected);}catch(e){if(e instanceof SettingsSaveConflict)void inspectStoreInfoConflict(selected).then(setConflict).catch(()=>undefined);throw e;}});
  }
  async function discardConflict(){
    if(!scope||!conflict||busy||!await confirmAction("現在の店舗情報を残し、端末に保留した入力内容だけを破棄しますか？ サーバーの設定は変更しません。"))return;
    setBusy(true);
    try{const actual=await discardStoreInfoConflict(scope,conflict);if(!alive.current)return;
      setConflict(undefined);setInitial(actual);setName(actual.name);setFields(actual.profile);setPendingLocked(false);setUncertain(false);setError("");notify("保留入力を破棄しました");
    }catch(e){if(alive.current)showPending(e,scope);}finally{if(alive.current)setBusy(false);}
  }
  async function save(){
    if(!initial||!scope||busy||uncertain)return;
    setBusy(true);setError("");
    const stop=startLoading("店舗情報を保存中…");
    try{
      await saveStoreInfo(scope,initial,name,{...fields,postalCode:normalizePostalCode(fields.postalCode),registration:fields.registration.normalize("NFKC").toUpperCase()});
      if(alive.current){setPendingLocked(false);notify("店舗情報を保存しました");await detailTransition("back",onBack);}
    }catch(e){
      if(alive.current){
        if(e instanceof SettingsSaveUncertain||e instanceof SettingsSaveConflict){showPending(e,scope);}
        else if(!isNavigationInterruption(e)){
          setError(publicErrorMessage(e,"店舗情報を保存できません"));
          if(requiresOperationRecovery(e))recoverOperation(e);else fail(e);
        }
      }
    }finally{stop();if(alive.current)setBusy(false);}
  }
  return <section className="stack store-info-screen">
    <BackHeading title="店舗情報" onBack={onBack} disabled={busy}/>
    <p>設定した店舗情報は領収書の初期値になります。住所・電話番号などは必要になった時に登録できます。</p>
    {!initial?(error?<p role="alert">{error}</p>:<SkeletonRows label="店舗情報を読み込み中" rows={4}/>):<form className="stack" onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset disabled={busy||pendingLocked} className="stack" style={{border:0,padding:0,margin:0,minWidth:0}}><RequiredLegend/><label>店舗名 <RequiredMark/><input required aria-label="店舗名" value={name} onChange={e=>setName(e.target.value)} aria-invalid={!validShopName(name,initial?.name)} aria-describedby="profile-shop-name-count"/><small id="profile-shop-name-count" className={!validShopName(name,initial?.name)?"danger":undefined}>{shopNameLength(name)} / 20文字（現在の名前を維持する場合は変更不要）</small></label>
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
      <details><summary>領収書の追加情報（登録番号など・該当者のみ）</summary><label>登録番号<input value={fields.registration} maxLength={14} placeholder="Tから始まる13桁" onChange={e=>edit("registration",e.target.value)}/></label><small>登録番号だけで適格請求書の要件を満たすことを保証するものではありません。</small></details>
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      {conflict&&<section className="stack"><h3>現在の店舗情報（サーバー）</h3><p>{conflict.actual.name}</p>
        {Object.values(conflict.actual.profile).filter(Boolean).map((value,i)=><small key={i}>{value}</small>)}
        <Button type="button" variant="outline" disabled={busy} onClick={()=>void discardConflict()}>現在の設定を残し保留入力を破棄</Button></section>}
      {uncertain&&scope&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{setBusy(true);void checkResult(scope).catch(e=>showPending(e,scope)).finally(()=>setBusy(false));}}>保存結果を確認する</Button>}
      <ActionReason id="store-save-reason" reason={!busy&&!validShopName(name,initial?.name)&&"店舗名を確認してください。"}/><Button aria-describedby={!busy&&!validShopName(name,initial?.name)?"store-save-reason":undefined} type="submit" disabled={busy||uncertain||!validShopName(name,initial?.name)}>保存する</Button>
    </form>}
  </section>;
}
