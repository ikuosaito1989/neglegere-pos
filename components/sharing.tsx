import {useRetainedBackScreen} from "./use-retained-back-screen";
import {ActionReason,RequiredMark} from "./required-field";
import {SkeletonImage} from "./skeleton";
import { native } from "../lib/platform";
import {CloudStoreGuide} from "./cloud-store-guide";
import {StoreConfirmationStopped,storeTimeoutMessage} from "../lib/store-confirmation";
import {guidePending,transferPendingGuide} from "../lib/first-guide-state";
import {sessionHash} from "../lib/shared-offline";
import { sharedLogout } from "../lib/shared-logout";
import { logoutBlocked } from "../lib/logout-state";
import { confirmDiscardApproval } from "../lib/unsaved-drafts";
import {capturePageLifecycle,isNavigationInterruption,pageLifecycleEnded} from "../lib/page-lifecycle";
import {useUnsavedGuard} from "./unsaved-guard";
import {StaffDisplayName,staffNameOwner,prepareNameEdit,type NameEdit} from "./staff-display-name";
import {PendingStaffChanges} from "./pending-staff-changes";
import {captureSettingsOwner,listPendingMemberSettings,memberPendingId,pendingRecordBase,stageSettingsSave,clearPendingSettings,SettingsSaveUncertain,SettingsSaveConflict,type PendingMemberAccess} from "../lib/pending-settings-save";
import {verifyMemberSettings,verifyAndResolveMember} from "../lib/member-settings-save";
import {recoverOperation} from "../lib/operation-recovery";
import { receiptContentHash, type ReceiptRecord } from "../lib/receipt-model";
import {permission} from "../lib/insights"
import { assertNoCartDrafts, withCartWriteLock } from "../lib/cart-drafts";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { startLoading,withLoading } from "../lib/loading";
import { invitationMessage, invitationCode, invitationImage, invitationError, shareCancelled } from "../lib/invite";
import { detailTransition } from "../lib/detail-transition";
import {discardDetailScroll,scrollToPageTop} from "../lib/scroll";
import { ChevronRight, ScanLine, ImageIcon, Keyboard, UserRoundPlus, UserRoundMinus, UsersRound, Store, Clock, Share, Download, Copy as CopyIcon, Laptop, Wallet, History, RefreshCw, X } from "lucide-react";
import "./invitation.css";
import "./staff-account.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { RoleGuide } from "./role-guide";
import QR from "qrcode";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import { fromPhoto } from "./scan-tools";
import {
  api,
  confirmedRoleKey,scopeBlockedKey,
  labels, ownStaffStore, effectiveStaffDisplayName,
  refresh,refreshOwnerManagement,interruptStoreConfirmation,
  remoteId,
  selectShared,
  sharedDisconnected,
  useShared,
  type SharedShop,
  type Account,
} from "../lib/shared";
import { notify, fail, usePOS, download } from "../lib/store";
import {
  currentShopId,shopGeneration,
  shops,
  sourceKey,
  archiveKey,
  sharedDestination,
  localShopSelectionStamp,
} from "../lib/shops";
import { signatureBytes } from "../lib/refund-signature";
import { backup } from "../lib/backup";
import { openShopDatabase,type Sale,type Item } from "../lib/db";
type Preview = { stores: SharedShop[]; expires: number; name?: string };
type Roles = Record<string, string>;
const inviteCode = (s: string) =>
  s.trim().split("#invite=").pop()!.toUpperCase();
const pending = "pos.approval";
const challenge = async (v: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
export function useSharing(tab: number | undefined) {
  const [external, set] = useState("");
  const ready=tab!==undefined;
  const resumeRef=useRef<()=>void>(()=>{});
  const previousTab=useRef(tab);
  useEffect(() => {
    if (!ready) return;
    if (location.hash.startsWith("#invite=")) {
      queueMicrotask(() => set(inviteCode(location.hash)));
      return;
    }
    if (
      location.hash === "#login-complete" ||
      location.hash === "#login-expired"
    ) {
      const expired = location.hash === "#login-expired";
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
      if (expired) {
        native?.finishApproval();
        localStorage.removeItem(pending);
        notify("ログインの有効期限が切れました。もう一度お試しください");
      } else if (
        !localStorage.getItem(pending) &&
        !localStorage.getItem("pos.session")
      ) {
        notify("ホーム画面から「ぽす」を開くとログインが完了します");
      }
    }
    let running = false, again = false, disposed = false;
    let runningLifecycle=-1, runningToken:string|null=null;
    let wakeEpoch=0,runningWake=-1;
    let resumeTimer:ReturnType<typeof setTimeout>|undefined;
    let observedToken=localStorage.getItem("pos.session");
    function forgetDisplayedSession(){
      observedToken=localStorage.getItem("pos.session");
      usePOS.setState({ cart: [], discount: "", discountMode:"yen", notes:undefined, id: "" });
      interruptStoreConfirmation();
      useShared.setState({ account: null, active: null, offline: false, pendingCount:0 });
    }
    function selectedStoreCurrent(){
      // Shared operations already require the origin's selected remote ID;
      // keep the document pinned, but never expose its previous store after
      // another tab selects a different one. Do not reload/redirect a draft.
      if(!remoteId||(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===remoteId)return true;
      interruptStoreConfirmation();
      useShared.setState({active:null,account:null,offline:false,refreshing:false,syncingInitial:false,syncProgress:null,pendingCount:0,cachedCheckoutDiscounts:false,cachedCheckoutNotes:false,confirmationPaused:true,error:"店舗またはログイン状態が変更されました"});
      return false;
    }
    async function resume() {
      if (disposed||document.hidden||pageLifecycleEnded()||logoutBlocked()) return;
      if(!selectedStoreCurrent())return;
      // A frozen/BFCache document may not have delivered another tab's
      // storage event. Never retain an old account's visible store on resume.
      if(observedToken!==localStorage.getItem("pos.session"))forgetDisplayedSession();
      const lifecycle=capturePageLifecycle(), token=localStorage.getItem("pos.session");
      if(running){
        if(lifecycle!==runningLifecycle||token!==runningToken){again=true;interruptStoreConfirmation();}
        else if(wakeEpoch!==runningWake)again=true;
        return;
      }
      running = true;runningLifecycle=lifecycle;runningToken=token;runningWake=wakeEpoch;
      try {
        const v = native ? native.approval() : localStorage.getItem(pending);
        if (v) {
          if (Date.now() > Number(localStorage.getItem("pos.until"))) {
            native?.finishApproval();
            localStorage.removeItem(pending);
            notify("承認期限が切れました");
          } else {
            // Login exchange changes authentication, so never abort/replay
            // a request whose result could be uncertain. Unblock only UI.
            const timeout=remoteId?setTimeout(()=>{
              if(!disposed&&!pageLifecycleEnded(lifecycle)&&!useShared.getState().active&&token===localStorage.getItem("pos.session"))
                useShared.setState({error:storeTimeoutMessage,confirmationPaused:true});
            },5000):undefined;
            try {
              if ((await api<{ token?: string }>("exchange", v)).token) {
                native?.finishApproval();
                localStorage.removeItem(pending);
                localStorage.removeItem("pos.pick");
                if(observedToken!==localStorage.getItem("pos.session"))forgetDisplayedSession();
                notify("ログインしました");
              }
            }finally{clearTimeout(timeout);}
          }
        }
        await refresh(true);
        observedToken=localStorage.getItem("pos.session");
      } catch (e) {
        if (!disposed && navigator.onLine && !document.hidden && !isNavigationInterruption(e) && !(e instanceof StoreConfirmationStopped)) fail(e);
      } finally {
        running = false;
        // pageshow may arrive before Safari has rejected the suspended
        // request. Do not lose the resume; reconcile immediately afterwards.
        if(again){again=false;if(!useShared.getState().confirmationPaused||runningLifecycle!==capturePageLifecycle()||runningToken!==localStorage.getItem("pos.session"))void resume();}
      }
    }
    void resume();
    function scheduleResume(){
      if(disposed||document.hidden)return;
      clearTimeout(resumeTimer);
      // pageshow and visibilitychange commonly describe the same wake.
      resumeTimer=setTimeout(()=>{
        // A new burst while an older account/read is in flight must leave
        // one trailing revalidation. The older response may predate a role
        // change; paired events inside this debounce still count only once.
        wakeEpoch++;
        void resume();
      },30);
    }
    function onVisibility(){
      if(document.hidden){wakeEpoch++;return;}
      scheduleResume();
    }
    function onOnline(){wakeEpoch++;scheduleResume();}
    const timer = setInterval(() => {
      if (!useShared.getState().confirmationPaused && (localStorage.getItem(pending) || (remoteId && (useShared.getState().offline || useShared.getState().pendingCount)))) void resume();
    }, 5000);
    function offline() {
      if(!document.hidden&&!pageLifecycleEnded())sharedDisconnected();
    }
    function pageShow(event:PageTransitionEvent){if(event.persisted)scheduleResume();}
    function pageHide(){interruptStoreConfirmation();}
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow",pageShow);window.addEventListener("pagehide",pageHide);
    function sessionChanged(e: StorageEvent) {
      if(e.key==="pos.remote"&&remoteId){
        if(!selectedStoreCurrent())return;
        if(!useShared.getState().active){wakeEpoch++;scheduleResume();}
      }
      if (e.key === archiveKey(currentShopId)) {
        useShared.setState({ archived: sharedDestination(currentShopId) });
        void resume();
      }
      if(e.key===scopeBlockedKey()&&remoteId){
        if(e.newValue){interruptStoreConfirmation();useShared.setState({active:null,account:null,offline:false,error:"店舗の権限を確認できません。再接続してください"});}
        else if(localStorage.getItem("pos.session")){wakeEpoch++;scheduleResume();}
      }
      if(e.key===confirmedRoleKey()&&remoteId&&useShared.getState().active&&useShared.getState().active?.role!==e.newValue){
        interruptStoreConfirmation();useShared.setState({active:null,account:null,offline:false});void resume();
      }
      if (e.key === "pos.session") {
        forgetDisplayedSession();
        void resume();
      }
    }
    resumeRef.current=scheduleResume;
    window.addEventListener("storage", sessionChanged);
    window.addEventListener("pos:native-resume", scheduleResume);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", offline);
    return () => {
      disposed=true;resumeRef.current=()=>{};interruptStoreConfirmation();
      clearInterval(timer);clearTimeout(resumeTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow",pageShow);window.removeEventListener("pagehide",pageHide);
      window.removeEventListener("storage", sessionChanged);
      window.removeEventListener("pos:native-resume", scheduleResume);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", offline);
    };
  }, [ready]);
  useEffect(()=>{
    const previous=previousTab.current;previousTab.current=tab;
    // Preserve an explicit tab navigation's refresh without remounting the
    // lifecycle listeners and losing the current in-flight wake.
    if(previous!==undefined&&tab!==undefined&&previous!==tab)resumeRef.current();
  },[tab]);
  return external;
}
function useInviteClock() {
  const [now,set]=useState(Date.now);
  useEffect(()=>{
    const update=()=>set(Date.now());
    const timer=setInterval(update,1000);
    document.addEventListener("visibilitychange",update);
    window.addEventListener("focus",update);
    return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",update);window.removeEventListener("focus",update)};
  },[]);
  return now;
}
function remaining(expires:number,now:number) {
  const seconds=Math.max(0,Math.ceil((expires-now)/1000));
  return seconds>0?"残り "+Math.floor(seconds/60)+"分 "+(seconds%60)+"秒":"期限切れ";
}
function Countdown({expires}: {expires:number}) {
  const now=useInviteClock();
  return <small>{expires>now?remaining(expires,now):"期限切れです。再発行を依頼してください"}</small>;
}
function Stores({ stores }: { stores: SharedShop[] }) {
  return (
    <>
      {stores.map((s) => (
        <p key={s.id}>
          {s.name} ・ {labels[s.role]}
        </p>
      ))}
    </>
  );
}
function Copy({ text, label="コピー", allowed }: { text: string; label?:string; allowed?:()=>boolean }) {
  const [copied, set] = useState(false);
  return (
    <Button
      variant="outline"
      onClick={() => {
        if(allowed&&!allowed()){notify("ログイン状態を確認してください");return;}
        void navigator.clipboard.writeText(text).then(
          () => set(true),
          () => notify("長押ししてコピーしてください"),
        );
      }}
    >
      <CopyIcon size={16} aria-hidden="true"/>{copied ? "コピーしました" : label}
    </Button>
  );
}
export function ExternalInvite({ code }: { code: string }) {
  const [data, set] = useState<Preview>();
  const [error, message] = useState("");
  useEffect(() => {
    const parsed=invitationCode(code);
    if(!parsed){queueMicrotask(()=>message("招待コードを確認してください"));return}
    let current=true;
    const stop=startLoading("招待内容を確認中…");
    void api<Preview>("preview", { code:parsed }).then(value=>{if(current)set(value)}, e=>{if(current)message(invitationError(e))}).finally(stop);
    return()=>{current=false;stop();};
  }, [code]);
  return (
    <section>
      <h1>スマホレジ「ぽす」への招待</h1>
      {error}
      {data && (
        <>
          <Stores stores={data.stores} />
          <Countdown expires={data.expires} />
          <h2>{code}</h2>
          <Copy text={code} />
          <p>
            ホーム画面から「ぽす」を起動し、設定の「店舗に参加する」でコードを入力してください。
          </p>
          <p>
            未インストールの場合は下のリンクを開き、ブラウザの共有メニューから「ホーム画面に追加」を選んでください。
          </p>
          <Button
            onClick={() => {
              history.replaceState(null, "", "/");
              location.reload();
            }}
          >
            「ぽす」を開く
          </Button>
        </>
      )}
    </section>
  );
}
function Join({onBack}: {onBack?: () => void}) {
  const [code,set]=useState(""),[name,rename]=useState(""),[data,show]=useState<Preview>();
  const [busy,setBusy]=useState(false),[error,showError]=useState("");
  const accepted=useRef(false),working=useRef(false),alive=useRef(true);
  const methodsRetained=useRetainedBackScreen(Boolean(data),()=>alive.current&&!accepted.current);
  const now=useInviteClock();
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
  useUnsavedGuard(()=>!accepted.current&&(code!==""||name!=="")?JSON.stringify([code,name]):undefined);
  async function check(input:string|File) {
    if(working.current)return;
    working.current=true;setBusy(true);showError("");
    const stop=startLoading("招待内容を確認中…");
    try{
      let raw:string|undefined;
      if(typeof input==="string")raw=input;
      else {
        // The existing decoder uses local canvas + Worker/WASM; never upload
        // the image, image metadata, or a QR-supplied URL to any endpoint.
        try{raw=await fromPhoto(input)}catch{if(alive.current)showError("QR画像を読み込めませんでした。画像を選び直してください。");return}
        if(!raw){if(alive.current)showError("招待QRを読み取れませんでした。QRが1つ写った画像を選んでください。");return}
      }
      const parsed=invitationCode(raw??"");
      if(!parsed){if(alive.current)showError("ぽすの招待QRまたは英数字8桁の招待コードを確認してください。商品や決済のQRは参加に使えません。");return}
      if(!alive.current)return;
      accepted.current=false;set(parsed);show(undefined);
      // Only the normalized code reaches the authoritative existing preview.
      const result=await api<Preview>("preview",{code:parsed});
      if(!result.stores?.length||result.stores.some(store=>store.role!=="staff"&&store.role!=="cashier")||!Number.isFinite(result.expires))throw Error("招待が無効です。再発行を依頼してください");
      stop();
      if(alive.current)await detailTransition("forward",()=>{methodsRetained.capture();show(result);if(parsed!==code)rename("");});
    }catch(e){if(alive.current)showError(invitationError(e));}
    finally{stop();working.current=false;if(alive.current)setBusy(false);}
  }
  async function join() {
    if(!data||working.current||(!data.name&&!name.trim()))return;
    working.current=true;setBusy(true);showError("");
    try {
      await withLoading("店舗への参加を確認中…",async()=>{
        // Preview is never permission to join. The same server action must
        // revalidate expiration, one-time use, targets and current identity.
        await api("join",{code,name:data.name?undefined:name.trim()});
        accepted.current=true;
        if(alive.current){discardDetailScroll();show(undefined);set("");rename("");scrollToPageTop();}
        notify("店舗に参加しました");
        try{if(data.stores.length===1&&!usePOS.getState().cart.length)await selectShared(data.stores[0].id);
        else await refresh();}
        catch{notify("店舗に参加しました。店舗一覧を読み込み直してください。");}
      });
    }catch(e){if(alive.current)showError(invitationError(e,true));}
    finally{working.current=false;if(alive.current)setBusy(false);}
  }
  const backToMethods=()=>{show(undefined);showError("");};
  return <>
    <div {...methodsRetained.props}><section className="invite-screen">
      {onBack?<BackHeading title="店舗に参加する" disabled={busy} onBack={onBack}/>:<h2>店舗に参加する</h2>}
      {!data&&error&&<p className="invite-error" role="alert">{error}</p>}
      <p className="muted">招待を受け取った方法を選んでください。</p>
      <label className="invite-method invite-method-primary" aria-disabled={busy}>
        <ScanLine size={28} aria-hidden="true"/><span><b>QRを読み取る</b><small>相手の画面をカメラで読み取る</small></span><ChevronRight aria-hidden="true"/>
        <input type="file" accept="image/*" capture="environment" aria-label="QRを読み取る" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void check(file)}}/>
      </label>
      <label className="invite-method" aria-disabled={busy}>
        <ImageIcon size={28} aria-hidden="true"/><span><b>QR画像から参加</b><small>送られてきた画像を選ぶ</small></span><ChevronRight aria-hidden="true"/>
        <input type="file" accept="image/*" aria-label="QR画像を読み込む" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void check(file)}}/>
      </label>
      <div className="invite-card invite-code-entry">
        <h3><Keyboard size={24} aria-hidden="true"/>招待コードで参加</h3>
        <form onSubmit={e=>{e.preventDefault();void check(code)}}>
          <label className="sr-only" htmlFor="invite-code-input">招待コード</label>
          <input aria-required="true" id="invite-code-input" placeholder="招待コード（英数字8桁）" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code} disabled={busy} aria-invalid={Boolean(code&&!/^[A-Z0-9]{8}$/.test(code))||undefined} onChange={e=>{accepted.current=false;showError("");set(invitationCode(e.target.value)??e.target.value.trim().toUpperCase())}}/>
          <ActionReason id="invite-code-reason" reason={!busy&&!/^[A-Z0-9]{8}$/.test(code)&&"英数字8桁の招待コードを入力してください。"}/><Button aria-describedby={!busy&&!/^[A-Z0-9]{8}$/.test(code)?"invite-code-reason":undefined} disabled={busy||!/^[A-Z0-9]{8}$/.test(code)} type="submit">招待を確認</Button>
        </form>
      </div>
      {busy&&<p role="status" className="muted">招待を確認中…</p>}
      <small className="invite-footnote">招待は発行から30分間・1回限りです。</small>
    </section></div>
    {data&&<div data-back-retained-front><section className="invite-screen">
      {onBack?<BackHeading title="店舗に参加する" disabled={busy} protect={action=>action()} onBack={backToMethods}/>:<h2>店舗に参加する</h2>}
      {error&&<p className="invite-error" role="alert">{error}</p>}
      <div className="invite-card invite-join-confirmation">
      <h3>招待内容を確認</h3>
      <Stores stores={data.stores}/>
      <div className="invite-expiry"><Clock size={16} aria-hidden="true"/>{remaining(data.expires,now)}・1回限り</div>
      {data.name?<p>{data.name} として参加</p>:<label>店舗内で他のスタッフと異なる表示名 <RequiredMark/><input aria-required="true" placeholder="表示名" maxLength={40} value={name} disabled={busy} onChange={e=>rename(e.target.value)}/></label>}
      <ActionReason id="join-reason" reason={!busy&&(data.expires<=now?"招待の期限が切れています。":!data.name&&!name.trim()?"表示名を入力してください。":false)}/><Button aria-describedby={!busy&&((!data.name&&!name.trim())||data.expires<=now)?"join-reason":undefined} disabled={busy||(!data.name&&!name.trim())||data.expires<=now} onClick={()=>void join()}>参加する</Button>
      <Button variant="ghost" disabled={busy} onClick={()=>void detailTransition("back",backToMethods)}>招待を確認し直す</Button>
      </div>
    </section></div>}
  </>;
}

function RoleCards({value,select,legend,icons=false,disabled=false}:{value:string;select:(value:"staff"|"cashier")=>void;legend:string;icons?:boolean;disabled?:boolean}) {
  const name=useId();
  return <fieldset className="invite-role-cards" aria-label={legend} disabled={disabled}>
    <legend className="sr-only">{legend}</legend>
    {([{value:"staff",name:"スタッフ",description:"商品管理・会計・売上確認",Icon:Laptop},{value:"cashier",name:"レジのみ",description:"スキャン・会計のみ",Icon:Wallet}] as const).map(({value:role,name:label,description,Icon})=><label className="invite-role-card" data-selected={value===role} key={role}>
      <input type="radio" name={name} value={role} checked={value===role} onChange={()=>select(role)}/>
      {icons&&<Icon size={28} aria-hidden="true"/>}<span><b>{label}</b><small>{description}</small></span>
    </label>)}
  </fieldset>;
}
type IssuedInvite = {code:string;expires:number;qr?:string;message:string;stores:SharedShop[]};
type HistoryInvite = Account["invitations"][number]&{roles:Roles};
function inviteRoles(targets:string):Roles {
  try{
    const parsed=JSON.parse(targets);
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return {};
    return Object.fromEntries(Object.entries(parsed).filter(entry=>entry[1]==="staff"||entry[1]==="cashier")) as Roles;
  }catch{return {}}
}
function historyStatus(invitation:HistoryInvite,now:number) {
  return invitation.consumed?"使用済み":invitation.revoked?"取消済み":invitation.expires<=now?"期限切れ":"未使用";
}
function InvitationHistoryRow({invitation,now,storeId,onReissue,onCancel}:{
  invitation:HistoryInvite;now:number;storeId:string;
  onReissue:(invitation:HistoryInvite)=>void;onCancel:(invitation:HistoryInvite)=>void;
}) {
  const status=historyStatus(invitation,now);
  const canReissue=!invitation.consumed&&!invitation.revoked;
  return <div className="invite-history-row">
    <div className="invite-history-heading"><span className="invite-state" data-state={status}>{status}</span><strong>{labels[invitation.roles[storeId] as SharedShop["role"]]}</strong></div>
    {status==="未使用"&&<div className="invite-expiry"><Clock size={16} aria-hidden="true"/>{remaining(invitation.expires,now)}</div>}
    {canReissue&&<div className="invite-history-actions">
      <Button variant="outline" onClick={()=>onReissue(invitation)}><RefreshCw size={17} aria-hidden="true"/>再発行</Button>
      {status==="未使用"&&<Button variant="outline" className="invite-danger" onClick={()=>onCancel(invitation)}><X size={17} aria-hidden="true"/>招待を取消</Button>}
    </div>}
  </div>;
}
function Management({ account, store, onBack }: { account: Account; store: SharedShop; onBack?: () => void }) {
  const stores=[store];
  const members=account.members.filter(member=>member.store===store.id);
  const invitations=account.invitations.map(invitation=>({...invitation,roles:inviteRoles(invitation.targets)})).filter(invitation=>invitation.roles[store.id]).sort((a,b)=>b.expires-a.expires);
  const [roles,set]=useState<Roles>({}),[person,edit]=useState(""),[assign,change]=useState<Roles>({});
  const [panel,setPanel]=useState<"overview"|"members"|"history">("overview");
  const [membersPage,setMembersPage]=useState(0),[invitationsPage,setInvitationsPage]=useState(0);
  const [nameEdit,setNameEdit]=useState<NameEdit>();
  const [issued,show]=useState<IssuedInvite>(),[sharing,setSharing]=useState(false);
  const initialRole=useRef(""),shareLock=useRef(false),mutationLock=useRef(false),issuedScope=useRef<()=>boolean>(()=>false);
  const now=useInviteClock();
  const [roleBusy,setRoleBusy]=useState(false),[roleError,setRoleError]=useState("");
  const [rolePresentation,setRolePresentation]=useState<{store:string;staff:string;token:string;name:string}>();
  const managementAlive=useRef(true);
  useEffect(()=>{managementAlive.current=true;return()=>{managementAlive.current=false}},[]);
  const issuedAllowed=useCallback(()=>issuedScope.current(),[]);
  const memberGuard=useUnsavedGuard(()=>person&&String(assign[store.id]??"")!==initialRole.current?JSON.stringify([person,assign]):undefined);
  const inviteGuard=useUnsavedGuard(()=>Object.keys(roles).length&&!issued?JSON.stringify(roles):undefined);
  const targetsFor=(r:Roles)=>stores.filter(s=>r[s.id]).map(s=>({...s,role:r[s.id] as SharedShop["role"]}));
  function currentOwner(token:string|null) {
    const current=useShared.getState();
    return Boolean(token&&navigator.onLine&&!logoutBlocked()&&!localStorage.getItem(scopeBlockedKey())&&(!localStorage.getItem(confirmedRoleKey())||localStorage.getItem(confirmedRoleKey())==="owner")&&!current.offline&&!current.error&&localStorage.getItem("pos.session")===token&&remoteId===store.id&&current.active?.id===store.id&&current.active.role==="owner"&&current.account?.owner&&(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===store.id&&current.account.stores.some(s=>s.id===store.id&&s.role==="owner"));
  }
  const authorizedBack=()=>managementAlive.current&&currentOwner(localStorage.getItem("pos.session"));
  const overviewRetained=useRetainedBackScreen(panel!=="overview"||Boolean(issued),authorizedBack);
  const membersRetained=useRetainedBackScreen(Boolean(person||nameEdit),authorizedBack);
  const historyRetained=useRetainedBackScreen(Boolean(issued)&&panel==="history",authorizedBack);
  async function issue(targets:Roles,previous?:string) {
    const token=localStorage.getItem("pos.session");
    if(!currentOwner(token)||!token||!targets[store.id])throw Error("招待する店舗を確認してください");
    const result=await api<{code:string;expires:number}>("invite",{targets,previous},store.id,20000,undefined,token);
    if(!currentOwner(token))return;
    const parsed=invitationCode(result.code);
    if(!parsed||parsed!==result.code||!Number.isFinite(result.expires))throw Error("招待の発行結果を確認できませんでした");
    try{await refreshOwnerManagement(store.id,token)}catch(error){
      if(!isNavigationInterruption(error))notify("招待を発行しましたが、現在の権限を確認できませんでした。招待履歴から確認してください");
      return;
    }
    if(!currentOwner(token))return;
    const targetsStores=targetsFor(targets);
    let qr:string|undefined;
    try{qr=await QR.toDataURL(parsed,{type:"image/png",width:360,margin:4,errorCorrectionLevel:"M"})}
    catch{notify("QR画像を作成できませんでした。招待コードをご利用ください");}
    if(!currentOwner(token))return;
    // A single server invitation backs the code, text and PNG. Generating or
    // saving the image cannot reissue the code or extend the expiry.
    issuedScope.current=()=>currentOwner(token);
    await detailTransition("forward",()=>{
      (panel==="history"?historyRetained:overviewRetained).capture();
      show({...result,code:parsed,qr,message:invitationMessage(targetsStores.map(s=>s.name),parsed),stores:targetsStores});
      set({});
    });

  }
  async function issueOnce(targets:Roles,previous?:string) {
    if(mutationLock.current)return;
    mutationLock.current=true;
    try{await withLoading("招待を発行中…",()=>issue(targets,previous))}
    catch{notify("招待を発行できませんでした。店舗・通信状況を確認し、招待履歴を確認してください")}
    finally{mutationLock.current=false;}
  }
  async function saveAccess(remove=false) {
    const token=localStorage.getItem("pos.session"),staff=person,expectedRole=initialRole.current;
    const chosen=assign[store.id];
    const role=remove?null:chosen==="staff"||chosen==="cashier"?chosen:undefined;
    const target=members.find(member=>member.staff===staff);
    if(!target||!token||!currentOwner(token)||mutationLock.current||!navigator.onLine||useShared.getState().offline||role===undefined||(!remove&&role===expectedRole)||(expectedRole!=="staff"&&expectedRole!=="cashier"))return;
    if(useShared.getState().pendingCount){notify("会計がクラウドに保存されてから操作してください。");return;}
    mutationLock.current=true;setRolePresentation({store:store.id,staff:target.staff,token,name:target.name});setRoleBusy(true);setRoleError("");
    const valid=()=>currentOwner(token)&&useShared.getState().account?.members.some(member=>member.store===store.id&&member.staff===staff&&member.role===expectedRole);
    let durable:PendingMemberAccess|undefined;
    const done=async()=>{
      if(!currentOwner(token))return;
      if(managementAlive.current)await detailTransition("back",()=>{edit("");change({});setRoleError("");});
      notify(remove?"この店舗から外しました":"権限を保存しました");

    };
    const errorText="変更結果を確認できませんでした。通信状況とスタッフ一覧を確認してください。";
    try{
      if(remove&&!await confirmAction(`「${store.name}」から「${target.name}」を外しますか？\nこのスタッフはこの店舗のアクセス権を失います。他の店舗やアカウント、確定済みの会計履歴は削除されません。`))return;
      if(!valid()){setRoleError("スタッフの権限が変更されました。開き直して確認してください。");return;}
      const scope=await captureSettingsOwner();
      if(scope.store!==store.id||scope.token!==token)throw new SettingsSaveUncertain();
      await withLoading(remove?"スタッフを外しています…":"権限を保存中…",async()=>{
        const existing=(await listPendingMemberSettings(scope)).find(row=>row.staff===staff);
        if(existing){
          if(existing.kind!=="memberAccess"||existing.nextRole!==role||existing.initialRole!==expectedRole)throw new SettingsSaveConflict();
          const verified=await verifyMemberSettings(existing,scope);
          if(verified==="applied"){await clearPendingSettings(existing,scope);await done();return;}
          if(verified!=="unchanged")throw new SettingsSaveConflict();
          // Same current membership + explicit user action only. No automatic
          // resend, and remove always repeats the confirmation above.
          durable=existing;
        }
        const row:PendingMemberAccess=durable??{...pendingRecordBase(memberPendingId(scope,staff,"memberAccess"),scope),kind:"memberAccess",staff,initialRole:expectedRole,nextRole:role};
        await stageSettingsSave(row,scope);durable=row;
        let acknowledged=false;
        try{
          await api("access",{staff,role,expectedRole},store.id,20000,undefined,scope.token);
          acknowledged=true;
          const verified=await verifyAndResolveMember(row,scope);
          if(verified==="conflict")throw new SettingsSaveConflict();
          if(verified!=="applied")throw new SettingsSaveUncertain();
          await done();
        }catch(error){
          if(!scope.current()||isNavigationInterruption(error))return;
          if(error instanceof Error&&error.message==="未同期の会計を同期してから操作してください"){
            // assertOnlineMutation stopped before the request; definitively not sent.
            await clearPendingSettings(row,scope);setRoleError(error.message);return;
          }
          if(acknowledged)throw error instanceof SettingsSaveConflict?error:new SettingsSaveUncertain();
          try{
            const result=await verifyAndResolveMember(row,scope);
            if(result==="applied"){await done();return;}
            if(result==="conflict")throw new SettingsSaveConflict();
          }catch(e){if(e instanceof SettingsSaveConflict)throw e;}
          throw new SettingsSaveUncertain();
        }
      });
    }catch(error){
      if(currentOwner(token)&&!isNavigationInterruption(error)){
        setRoleError(errorText);
        const current=durable;
        recoverOperation(error,current?async()=>{
          const scope=await captureSettingsOwner();
          const result=await verifyAndResolveMember(current,scope);
          if(result==="applied"){notify("変更結果を確認しました");}
          else if(result==="conflict")throw new SettingsSaveConflict();
        }:undefined);
      }
    }finally{mutationLock.current=false;setRolePresentation(undefined);setRoleBusy(false);}
  }
  async function confirmHistory(invitation:HistoryInvite,reissue=false) {
    const r=invitation.roles;
    if(Object.keys(r).length>1)return confirmAction(
      "この招待コードは複数の店舗を対象にしています。取り消すと、このコードはすべての対象店舗で使えなくなります。"+
      (reissue?`新しいコードの対象は「${store.name}」のみです。`:"")+"続けますか？");
    return confirmAction(reissue?"現在の招待コードを無効にして再発行しますか？":"この招待コードを取り消しますか？");
  }
  async function revoke(invitation:HistoryInvite) {
    if(mutationLock.current||historyStatus(invitation,now)!=="未使用")return;
    mutationLock.current=true;
    const token=localStorage.getItem("pos.session");
    try{
      if(!await confirmHistory(invitation)||!currentOwner(token)||!token)return;
      await withLoading("招待を取り消し中…",async()=>{
        await api("revoke",invitation.id,store.id,20000,undefined,token);
        const latest=await refreshOwnerManagement(store.id,token);
        const actual=latest.invitations.find(item=>item.id===invitation.id);
        if(!actual?.revoked||!currentOwner(token))throw new SettingsSaveUncertain();
      });
      notify("招待を取り消しました");
    }catch{notify("招待を取り消せませんでした。招待履歴と通信状況を確認してください");}
    finally{mutationLock.current=false}
  }
  async function reissue(invitation:HistoryInvite) {
    if(invitation.consumed||invitation.revoked||mutationLock.current)return;
    const token=localStorage.getItem("pos.session");
    if(!await confirmHistory(invitation,true)||!currentOwner(token))return;
    await issueOnce({[store.id]:invitation.roles[store.id]},invitation.id);
  }
  async function shareInvite(image=false) {
    if(!issued||!issuedScope.current()||issued.expires<=now||shareLock.current)return;
    shareLock.current=true;setSharing(true);
    try{
      if(image) {
        if(!issued.qr)throw Error("QR画像がありません");
        const file=invitationImage(issued.qr);
        if(native) await native.shareFile(file,file.name);
        else if(navigator.share&&navigator.canShare?.({files:[file]})){
          await navigator.share({files:[file]});
          if(issuedScope.current())notify("QR画像の共有が完了しました");
        }else{
          download(file,file.name);
          if(issuedScope.current())notify("QR画像の保存を開始しました");
        }
      }else{
        if(native) return await native.shareText(issued.message);
        if(!navigator.share){
          const details=document.querySelector<HTMLDetailsElement>(".invite-message-details");
          if(details){details.open=true;requestAnimationFrame(()=>details.scrollIntoView({block:"start",behavior:"instant"}));}
          notify("招待文を確認してコピーしてください");return;
        }
        await navigator.share({text:issued.message});
        if(issuedScope.current())notify("招待の共有が完了しました");
      }
    }catch(error){
      // Closing the native share sheet is normal, never a snackbar/incident.
      // Error strings may contain invitation data; do not send them to monitoring.
      if(!shareCancelled(error)&&issuedScope.current())notify(image?"QR画像を保存・共有できませんでした。もう一度お試しください。":"招待を共有できませんでした。招待文をコピーしてください。");
    }finally{shareLock.current=false;setSharing(false);}
  }
  const historyRow=(invitation:HistoryInvite)=><InvitationHistoryRow key={invitation.id} invitation={invitation} now={now} storeId={store.id} onCancel={invitation=>void revoke(invitation)} onReissue={invitation=>void reissue(invitation)}/>;
  const go=(next:typeof panel)=>void detailTransition("forward",()=>{overviewRetained.capture();if(next==="members")setMembersPage(0);if(next==="history")setInvitationsPage(0);setPanel(next);});
  const finishIssued=()=>{show(undefined);issuedScope.current=()=>false;};
  const completeIssued=()=>void detailTransition("back",()=>{finishIssued();setPanel("overview");},{backSteps:panel==="history"?2:1});
  const expired=Boolean(issued&&issued.expires<=now);
  const disabled=sharing||roleBusy;
  const direct=(action:()=>void)=>action();
  return <>
    <div {...overviewRetained.props}><section className="invite-screen">
      {onBack?<BackHeading title="スタッフ・招待" disabled={disabled} protect={inviteGuard} onBack={onBack}/>:<h2>スタッフ・招待</h2>}
      <PendingStaffChanges store={store.id}/>
      <Button variant="outline" className="invite-staff-link" onClick={()=>go("members")}><UsersRound size={24} aria-hidden="true"/><b>スタッフ一覧</b><small>登録済みスタッフを見る</small><ChevronRight size={18} aria-hidden="true"/></Button>
      <div className="invite-card invite-create">
        <h3><UserRoundPlus size={26} aria-hidden="true"/>スタッフを招待</h3>
        <p className="muted">招待する相手の権限を選んでください。</p>
        <div className="invite-store-row muted"><Store size={20} aria-hidden="true"/><span>{store.name}</span></div>
        <RoleCards value={roles[store.id]||""} select={role=>set({[store.id]:role})} legend="招待する権限" icons/>
        <RoleGuide text/>
        <ActionReason id="invite-role-reason" reason={!roles[store.id]&&"招待する権限を選んでください。"}/><Button aria-describedby={!roles[store.id]?"invite-role-reason":undefined} disabled={!roles[store.id]} onClick={()=>void issueOnce(roles)}><Share size={21} aria-hidden="true"/>招待を発行</Button>
        <small className="invite-footnote">発行から30分間・1回限り</small>
      </div>
      <div className="invite-card invite-history">
        <div className="invite-history-title"><h3><History size={24} aria-hidden="true"/>招待履歴</h3><Button variant="ghost" disabled={!invitations.length} onClick={()=>go("history")}>すべて見る <ChevronRight size={17} aria-hidden="true"/></Button></div>
        {invitations.length?historyRow(invitations[0]):<p className="muted">招待履歴はありません。</p>}
      </div>
    </section></div>
    {(panel!=="overview"||issued)&&<div data-back-retained-front>
      {panel==="members"&&<>
        <div {...membersRetained.props}><section className="invite-screen">
          <BackHeading title="スタッフ一覧" disabled={disabled} protect={direct} onBack={()=>setPanel("overview")}/>
      <PendingStaffChanges store={store.id}/>
      {!members.length&&<p className="muted">登録済みスタッフはありません。</p>}
      <Paginated items={members} label="店舗メンバー" page={membersPage} onPageChange={setMembersPage} render={page=>page.map(member=><div key={member.staff} className="invite-member-row">
        <Button variant="outline" onClick={()=>void detailTransition("forward",()=>{membersRetained.capture();edit(member.staff);initialRole.current=member.role;change({[store.id]:member.role});setRoleError("")})}>{member.name} ・ {labels[member.role]}　権限を編集</Button>
        {account.staffDisplayNames&&Number.isSafeInteger(member.nameRevision)&&<Button variant="ghost" aria-label={member.name+"の表示名を編集"} onClick={async()=>{
          const token=localStorage.getItem("pos.session");
          if(!token||!staffNameOwner(store.id,token)||!navigator.onLine||useShared.getState().offline||useShared.getState().pendingCount){notify("店舗・通信状況を確認してください");return;}
          try{const prepared=await prepareNameEdit({...member,nameRevision:member.nameRevision!});
            if(prepared.scope.store===store.id&&prepared.scope.token===token&&prepared.scope.current())void detailTransition("forward",()=>{membersRetained.capture();setNameEdit(prepared)});
          }catch(error){recoverOperation(error);}
        }}>表示名を編集</Button>}
      </div>)}/>
        </section></div>
        {(nameEdit||person)&&<div data-back-retained-front>{nameEdit?<StaffDisplayName edit={nameEdit} store={store} onBack={()=>setNameEdit(undefined)}/>:<section className="invite-screen">
          <BackHeading title="スタッフの権限編集" disabled={disabled} protect={memberGuard} onBack={()=>edit("")}/>
      <dl className="invite-role-edit-meta"><dt>店舗</dt><dd>{store.name}</dd><dt>スタッフ</dt><dd>{roleBusy&&rolePresentation?.store===store.id&&rolePresentation.staff===person&&currentOwner(rolePresentation.token)?rolePresentation.name:members.find(m=>m.staff===person)?.name}</dd></dl>
      <div className="role-picker-heading"><strong>権限</strong><RoleGuide/></div>
      <RoleCards value={assign[store.id]||""} select={role=>{change({[store.id]:role});setRoleError("")}} legend="スタッフの権限" disabled={roleBusy}/>
      {roleError&&<p className="invite-error" role="alert">{roleError}</p>}
          {members.some(m=>m.staff===person&&m.role==="staff") && assign[store.id]==="staff" && <Button variant="outline" onClick={async()=>{
            const code=prompt("本人の店舗分析画面にある16桁のコードを入力してください。空欄で許可を解除します。")?.trim().toLowerCase();
            if(code===undefined)return;
            if(code&&!/^[0-9a-f]{16}$/.test(code))return notify("コードを確認してください");
            if(store.id!==remoteId||!await confirmAction(store.name+" の店舗分析を"+(code?"10分間許可":"解除")+"しますか？"))return;
            try{const r=await permission(crypto.randomUUID(),{insight:"permit",staff:person,code:code||null});if(!r.updated)throw Error();notify(code?"許可を登録しました":"許可を解除しました")}catch{notify("管理者のログインと接続を確認してください")}
          }}>店舗分析の許可・解除</Button>}

      <ActionReason id="staff-role-reason" reason={!roleBusy&&(!assign[store.id]?"権限を選択してください。":assign[store.id]===members.find(m=>m.staff===person)?.role?"変更がありません。":false)}/><Button aria-describedby={!roleBusy&&(!assign[store.id]||assign[store.id]===members.find(m=>m.staff===person)?.role)?"staff-role-reason":undefined} disabled={roleBusy||!assign[store.id]||assign[store.id]===members.find(m=>m.staff===person)?.role} onClick={()=>void saveAccess()}>変更を保存</Button>
      <div className="invite-member-remove">
        <Button variant="ghost" disabled={roleBusy} className="invite-remove-action" onClick={()=>void saveAccess(true)}><UserRoundMinus size={22} aria-hidden="true"/>この店舗から外す</Button>
        <p className="muted">他の店舗やアカウントは削除されません</p>
      </div>
        </section>}</div>}
      </>}
      {panel==="history"&&<div {...historyRetained.props}><section className="invite-screen">
        <BackHeading title="招待履歴" disabled={disabled} protect={direct} onBack={()=>setPanel("overview")}/>
      {!invitations.length&&<p className="muted">招待履歴はありません。</p>}
      <Paginated items={invitations} label="招待履歴" page={invitationsPage} onPageChange={setInvitationsPage} render={page=>page.map(historyRow)}/>
      </section></div>}
      {issued&&<div data-back-retained-front><section className="invite-screen">
        <BackHeading title="スタッフを招待" disabled={disabled} protect={direct} onBack={finishIssued}/>
      <div className="invite-card invite-issued-summary">
        {issued.stores.map(s=><div key={s.id} className="invite-store-row"><Store size={23} aria-hidden="true"/><b>{s.name}</b><span className="invite-role-badge">{labels[s.role]}</span></div>)}
        <div className="invite-expiry"><Clock size={16} aria-hidden="true"/>{remaining(issued.expires,now)}・1回限り</div>
      </div>
      <div className="invite-card invite-qr-card">
        <h3>相手にこのQRを見せる</h3>
        <ol className="invite-steps"><li>相手のぽすで 設定 → 店舗に参加する</li><li>QRを読み取ってもらう</li></ol>
        {issued.qr?<SkeletonImage width={190} height={190} className="invite-qr-image" alt="招待QRコード" src={issued.qr}/>:<p className="muted">QR画像を作成できませんでした。招待コードをご利用ください。</p>}
        <strong className="invite-code">{issued.code}</strong>
        <Copy key={issued.code} text={issued.code} label="コードをコピー" allowed={issuedAllowed}/>
      </div>
      {expired&&<p className="invite-error" role="status">期限切れです。招待履歴から再発行してください。</p>}
      <Button disabled={expired||sharing} onClick={()=>void shareInvite()}><Share size={20} aria-hidden="true"/>招待を共有</Button>
      <Button variant="outline" disabled={expired||sharing||!issued.qr} onClick={()=>void shareInvite(true)}><Download size={20} aria-hidden="true"/>QR画像を保存</Button>
      <small className="invite-footnote">招待QRとコードは受け取る相手以外に共有しないでください。</small>
      <details className="invite-message-details">
        <summary>招待文を確認 <ChevronRight size={18} aria-hidden="true"/></summary>
        <p className="whitespace-pre-wrap break-all">{issued.message}</p>
        <Copy key={issued.message} text={issued.message} label="招待文をコピー" allowed={issuedAllowed}/>
      </details>
      <Button variant="outline" disabled={sharing} onClick={completeIssued}>完了</Button>
      </section></div>}
    </div>}
  </>;
}

function OwnerAccountDetails({account}:{account:Account}){
  const identity=account.identity;
  return <div className="staff-account-membership" aria-label="ログイン中のアカウント">
    <h3>ログイン中のアカウント</h3>
    <dl>
      <dt>名前</dt><dd>{identity?identity.displayName?.trim()||"未登録":"未確認"}</dd>
      <dt>メールアドレス</dt><dd>{identity?.email||"未確認"}</dd>
      <dt>ログイン方法</dt><dd>{identity?.provider==="google"?"Google":"未確認"}</dd>
      <dt>権限</dt><dd>管理者</dd>
    </dl>
    {!identity&&<small>アカウント情報を取得できません。通信状況と更新を確認してください。</small>}
  </div>;
}
function StaffAccountDetails({account,active,onLeave,disabled}:{
  account:Account;active:SharedShop|null;onLeave:(store:SharedShop)=>void;disabled:boolean;
}){
  const selected=ownStaffStore(account,remoteId);
  const current=selected&&active?.id===selected.id&&active.role===selected.role?selected:undefined;
  const currentName=effectiveStaffDisplayName(current);
  const memberships=account.stores.filter(store=>store.role!=="owner");
  return <div className="staff-account">
    <div className="staff-account-membership" aria-label="ログイン中のアカウント">
      <h3>ログイン中のアカウント</h3>
      <dl><dt>ログイン方法</dt><dd>招待コード（メールアドレス登録不要）</dd></dl>
    </div>
    {current&&<div className="staff-account-current">
      <span>{currentName?"あなたの名前":"参加時の名前"}</span>
      <strong>{currentName??account.name??"未確認"}</strong>
      {!currentName&&<small>この店舗での最新の名前は確認できません。</small>}
      <small>{current.name} ・ {labels[current.role]}</small>
    </div>}
    <h3>参加している店舗</h3>
    {!memberships.length&&<p className="muted">参加中の共有店舗はありません。</p>}
    {memberships.map(store=><article key={store.id} className="staff-account-membership" aria-label={store.name}>
      <div className="staff-account-membership-title"><strong>{store.name}</strong><span className="shop-storage-tag">{labels[store.role]}</span></div>
      <dl><dt>店舗での名前</dt><dd>{effectiveStaffDisplayName(store)??"未確認"}</dd></dl>
      <Button type="button" variant="outline" aria-label={store.name+" から退出"} disabled={disabled} onClick={()=>onLeave(store)}>この店舗から退出</Button>
    </article>)}
    {memberships.length>0&&<small>名前を変更する場合は各店舗の管理者にご相談ください。</small>}
    <small>共有店舗は通信切断時に会計のみ一時継続できます。端末内の店舗は登録不要です。</small>
  </div>;
}
export function Sharing({ panel = "all", onBack }: { panel?: "all" | "account" | "staff" | "join"; onBack?: () => void } = {}) {
  const { account: a, active, archived } = useShared();
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  async function login() {
    const standalone =
      matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone;
    const authWindow = !native && standalone ? window.open("about:blank", "_blank") : null;
    if (authWindow) authWindow.opener = null;
    setSigningIn(true);
    try {
      const v =
        crypto.randomUUID().replaceAll("-", "") +
        crypto.randomUUID().replaceAll("-", "");
      const c = await challenge(v);
      await api("begin", native ? await challenge("begin:" + c) : c);
      if (native) return await native.login(v,c);
      localStorage.setItem("pos.until", String(Date.now() + 300000));
      localStorage.setItem(pending, v);
      const authDocument =
        authWindow && !authWindow.closed ? authWindow.document : document;
      const form = authDocument.createElement("form");
      form.method = "POST";
      form.action = "https://neglegere.com/api/pos/approve";
      const field = authDocument.createElement("input");
      field.type = "hidden";
      field.name = "challenge";
      field.value = c;
      form.append(field);
      authDocument.body.append(form);
      form.submit();
    } catch (error) {
      authWindow?.close();
      fail(error);
    } finally {
      setSigningIn(false);
    }
  }
  async function share() {
    let stop=startLoading("共有店舗を確認中…");
    try {
    if (usePOS.getState().cart.length) throw Error("カートを空にしてください");
    if (sharedDestination(currentShopId)) throw Error("この店舗は共有済みです");
    const { db } = await import("../lib/db");
    await assertNoCartDrafts(db);
    if (await db.cashSessions.count() && !(await api<Account>("account")).cashClosing)
      throw Error("共有店舗のレジ締め機能を更新してから共有してください");
    const localStore = shops().find((s) => s.id === currentShopId)!;
    const name=localStore.name;
    if(localStore.profile&&!(await api<Account>("account")).storeProfiles)throw Error("店舗情報の共有に対応するまで端末内に保存します。");
    const transferToken = localStorage.getItem("pos.session");
    const transferStamp = localShopSelectionStamp();
    if(!transferToken) throw Error("管理者でログインしてください");
    const localSignatures = await db.refundSignatures.toArray();
    if(localSignatures.length && !navigator.locks) throw Error("署名付き店舗の共有移行には新しいブラウザが必要です。店舗は端末内に残ります。");
    if(localSignatures.length && !(await api<Account>("account")).refundSignatures) throw Error("受領サインの共有移行に対応していません。店舗は端末内に残ります。");
    if(localSignatures.length>256 || localSignatures.reduce((n,s)=>n+signatureBytes(s.signature).length,0)>4*1024*1024) throw Error("署名の共有移行上限（256件・4MB）を超えています。店舗は端末内に残ります。");
    stop();
    if (
      !await confirmAction(
        `「${name}」を共有店舗に切り替えますか？\n\nクラウド保存で、機種変更も安心。複数端末で使えます。${localSignatures.length?"\n受領サイン "+localSignatures.length+"件も保存します（管理者のみ閲覧）。":""}\n\n商品編集・管理には通信が必要です。`,
      )
    )
      return;
    stop=startLoading("共有店舗に切り替え中…");
    await withCartWriteLock(db.name,async()=>{
    await assertNoCartDrafts(db);
    const snapshot = JSON.parse(await backup());
    const hasNotes=(snapshot.sales as Sale[]).some(s=>s.memo||s.discountReason);
    const hasDiscounts=(snapshot.sales as Sale[]).some(s=>s.cartDiscount)||(snapshot.saleItems as Item[]).some(i=>i.lineDiscount);
    const hasAdHoc=(snapshot.saleItems as Item[]).some(i=>i.adHoc);
    const hasWebP=(snapshot.productImages as {src:string}[]).some(photo=>photo.src.startsWith("data:image/webp;"));
    if(hasNotes||hasDiscounts||hasAdHoc||hasWebP){
      const capabilities=await api<Account>("account");
      if(hasNotes&&!capabilities.checkoutNotes||hasDiscounts&&!capabilities.checkoutDiscounts||hasAdHoc&&!capabilities.adHocCheckout)
        throw Error("新しい会計履歴の共有に対応するまで端末内に保存します");
      if(hasWebP&&!capabilities.productImageWebP)
        throw Error("商品画像の新形式に対応するまで端末内に保存します");
    }
    const {refundSignatures, receiptRecords, inventoryMovements = [], ...data} = snapshot;
    const hasInventory=inventoryMovements.length>0||(data.products as {lowStockThreshold?:number|null}[]).some(p=>p.lowStockThreshold!=null);
    if(hasInventory){
      if(!navigator.locks||!(await api<Account>("account")).inventoryManagement)throw Error("在庫履歴の共有移行に対応していません。店舗は端末内に残ります");
      if(inventoryMovements.length>20000||new TextEncoder().encode(JSON.stringify(inventoryMovements)).length>4*1024*1024)throw Error("在庫履歴の共有移行上限（20,000件・4MB）を超えています。店舗は端末内に残ります");
    }
    const receipts=(receiptRecords??[]) as ReceiptRecord[];
    if(receipts.length>2000)throw Error("領収書発行履歴の共有移行上限を超えています");
    if(receipts.length&&(!navigator.locks||!(await api<Account>("account")).receipts))throw Error("領収書発行履歴の共有移行に対応していません。店舗は端末内に残ります");
    const issuedReceipts=await Promise.all(receipts.map(async r=>({saleId:r.saleId,firstIssueId:r.firstIssueId,issuedAt:r.issuedAt,contentHash:await receiptContentHash(r.saleId,r.fields)})));
    if(JSON.stringify(refundSignatures) !== JSON.stringify(localSignatures) || localStorage.getItem("pos.session") !== transferToken || localShopSelectionStamp() !== transferStamp) throw Error("署名またはログイン状態が変更されました。確認し直してください。");
    const guideCreator=guidePending(localStorage,{kind:"local",id:currentShopId,generation:shopGeneration})?await sessionHash(transferToken).catch(()=>undefined):undefined;
    if(localStorage.getItem("pos.session")!==transferToken||localShopSelectionStamp()!==transferStamp)throw Error("店舗またはログイン状態が変更されました。確認し直してください。");
    const key = sourceKey(currentShopId);
    const source = localStorage.getItem(key) || crypto.randomUUID();
    localStorage.setItem(key, source);
    const { id } = await api<{ id: string }>("share", {
      source,
      name,
      data: {...data,version:5},
      ...(localStore.profile?{storeProfile:localStore.profile}:{}),
      ...(refundSignatures.length ? {refundSignatures,refundSignaturesConfirmed:true} : {}),
      ...(issuedReceipts.length?{issuedReceipts}:{}),
      ...(inventoryMovements.length?{inventoryMovements}:{}),
    },undefined,20000,undefined,transferToken);
    if(localShopSelectionStamp() !== transferStamp||JSON.stringify(shops().find(s=>s.id===currentShopId))!==JSON.stringify(localStore)) throw Error("店舗の選択状態または情報が変更されました。元の店舗で共有状況を確認してください。");
    await assertNoCartDrafts(db);
    if(JSON.stringify(await db.inventoryMovements.toArray())!==JSON.stringify(inventoryMovements)||await db.inventoryDrafts.count()||await db.pendingInventoryAdjustments.count())throw Error("在庫履歴が変更されました。元の店舗で共有状況を確認してください");
    if(JSON.stringify(await db.receiptRecords.toArray())!==JSON.stringify(receipts))throw Error("領収書発行履歴が変更されました。元の店舗で共有状況を確認してください");
    if(JSON.stringify(await db.refundSignatures.toArray()) !== JSON.stringify(localSignatures)) throw Error("受領サインが変更されました。店舗は端末内に残ります。元の店舗で共有状況を確認してください。");
    if(guideCreator&&localStorage.getItem("pos.session")===transferToken)transferPendingGuide(localStorage,currentShopId,shopGeneration,id,guideCreator);
    localStorage.setItem(archiveKey(currentShopId), id);
    useShared.setState({ archived: id });
    await selectShared(id);
    });
    }finally{stop();}
  }
  async function downloadArchive() {
    const token = localStorage.getItem("pos.session");
    const account = await api<Account>("account");
    if (
      !token ||
      !archived ||
      !account.stores.some((s) => s.id === archived && s.role === "owner")
    )
      throw Error("共有した管理者でログインしてください");
    const database = openShopDatabase(currentShopId);
    try {
      const json = await backup(database);
      if (localStorage.getItem("pos.session") !== token) return;
      download(
        new Blob([json], { type: "application/json" }),
        "POS-共有前の店舗.json",
      );
    } finally {
      database.close();
    }
  }
  async function leave(store:SharedShop){
    const token=localStorage.getItem("pos.session");
    if(!token)return;
    const current=()=>localStorage.getItem("pos.session")===token&&
      useShared.getState().account?.owner===false&&useShared.getState().account?.stores.some(s=>s.id===store.id&&s.role===store.role);
    const database=openShopDatabase(store.id,"remote");
    try{
      if(!current())return;
      await assertNoCartDrafts(database);
      if(!current()||!await confirmAction(store.name+" から退出しますか？"))return;
      await withCartWriteLock(database.name,async()=>{
        await assertNoCartDrafts(database);
        if(!current())throw Error("店舗またはログイン状態が変更されました");
        await api("leave",undefined,store.id,20000,undefined,token);
        if(localStorage.getItem("pos.session")!==token)return;
        if(remoteId===store.id)await selectShared(undefined,true);
        else await refresh();
      });
    }catch(error){fail(error);}
    finally{database.close();}
  }
  return (
    <>
      {(panel === "all" || panel === "account") && <section>
        {onBack ? <BackHeading title="アカウント管理" onBack={onBack} disabled={busy || signingIn} /> : <h2>アカウント管理</h2>}
        {archived &&
          a?.stores.some((s) => s.id === archived && s.role === "owner") && (
            <details>
              <summary>共有前のバックアップ（必要な場合のみ）</summary>
              <p>共有に切り替えた時点の店舗データ（受領サイン画像を含む）を保存できます。ファイルの取り扱いにご注意ください。</p>
              <Button
                variant="outline"
                onClick={() => void withLoading("バックアップを作成中…", downloadArchive).catch(fail)}
              >
                共有前のバックアップを保存
              </Button>
            </details>
          )}
        {(!a||a.owner)&&<small>
          共有店舗は通信切断時に会計のみ一時継続できます。端末内の店舗は登録不要です。
        </small>}
        {a ? (
          <>
            {a.owner?<OwnerAccountDetails account={a}/>:<StaffAccountDetails account={a} active={active} onLeave={store=>void leave(store)} disabled={busy||signingIn}/>}
            {a.owner && !remoteId && !archived && (
              <CloudStoreGuide busy={busy} label={busy?"切り替え中…":"共有店舗に切り替える"} action={()=>{
                setBusy(true);void share().catch(fail).finally(()=>setBusy(false));
              }}/>
            )}
            <Button
              variant="ghost"
              onClick={async () => {
                if (usePOS.getState().cart.length)
                  return notify("カートを空にしてください");
                try {
                  const approval=await confirmDiscardApproval();
                  if(!approval)return;
                  if (await confirmAction("ログアウトしますか？この端末に保存した全共有店舗のデータの控えを削除します。端末内店舗やクラウドの原本は削除しません。スタッフの再参加には再招待が必要です。")&&approval()) {
                    await sharedLogout(true);
                  }
                } catch (error) { fail(error); }
              }}
            >
              ログアウト
            </Button>
            {a.owner && (
              <details>
                <summary>アカウントの退会</summary>
                <p>Neglegere共通アカウントを退会すると、所有するすべての共有店舗を廃止し、他のサービスでもログインできなくなります。スタッフのアクセスと招待も停止します。</p>
                <p>受付の30日後から売上や受領サインを含む店舗データの削除を開始します。スタッフ本人だけが閲覧できる店舗のクラウドAI履歴も対象です。</p>
                <p>事前にスタッフへ連絡し、全端末で会計と保留を片付け、クラウド保存待ちの会計がゼロになったことを確認してください。帳簿や必要な履歴を各自で保存してください。退会後はクラウドに保存できません。</p>
                <p>端末内店舗や保存済みファイルは残ります。他の利用者のデータもある端末では、サイトデータを一括で消さないでください。</p>
                <Button asChild variant="outline">
                  <a href="https://neglegere.com/me/settings" target="_blank" rel="noopener noreferrer">退会手続きへ</a>
                </Button>
              </details>
            )}
          </>
        ) : (
          <>
            {!remoteId&&!archived?<CloudStoreGuide busy={signingIn} label={signingIn?"ログイン画面を開いています…":"Googleで管理者ログイン"} action={()=>void login()}/>:<Button variant="outline" disabled={signingIn} onClick={()=>void login()}>Googleで管理者ログイン</Button>}
          </>
        )}
      </section>}
      {(panel === "all" || panel === "staff" || panel === "join") && (a?.owner ? (
        (panel !== "join" && active?.role === "owner") && <Management key={active.id} account={a} store={active} onBack={onBack} />
      ) : panel !== "staff" && <Join onBack={onBack} />)}
    </>
  );
}
