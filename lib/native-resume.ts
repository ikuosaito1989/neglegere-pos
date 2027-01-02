import {z} from "zod";
import {native} from "./platform";
import {db} from "./db";
import {remoteId,useShared} from "./shared";
import {currentShopId,shopGeneration,sharedDestination,localShops} from "./shops";
import {logoutBlocked,logoutEpochKey} from "./logout-state";
import {productSortOptions} from "./product-sort";

export const nativeResumeLifetime=24*60*60*1000;
const role=z.enum(["local","owner","staff","cashier"]);
const productView=z.strictObject({
  query:z.string().max(100),category:z.string().max(100).optional(),
  sort:z.enum(productSortOptions.map(([key])=>key)),stock:z.enum(["all","available","empty","unmanaged","low"]),
  page:z.number().int().min(0).max(5000),
});
export type NativeProductView=z.infer<typeof productView>;
const salesView=z.strictObject({view:z.literal("history"),page:z.number().int().min(0).max(5000)});
export type NativeSalesView=z.infer<typeof salesView>;
const identity=z.strictObject({
  database:z.string().min(1).max(200),
  remote:z.string().max(80).nullable(),
  // Native stores an opaque device-local handle, never the bearer credential.
  session:z.string().max(100).nullable(),
  logoutEpoch:z.string().max(100).nullable(),
  shop:z.string().max(80),
  generation:z.string().max(80).nullable(),
});
const checkpoint=z.strictObject({version:z.literal(1),at:z.number().int().positive(),
  scope:identity,role,tab:z.number().int().min(0).max(4),
  top:z.number().finite().min(0).max(10000000),product:productView.optional(),sales:salesView.optional(),
}).refine(value=>value.tab===0||value.product===undefined)
  .refine(value=>value.tab===3||value.sales===undefined)
  .refine(value=>value.role!=="cashier"||value.tab===2)
  .refine(value=>(value.scope.remote===null)===(value.role==="local"));
export type NativeResumeCheckpoint=z.infer<typeof checkpoint>;
type Identity=z.infer<typeof identity>;

export function parseNativeResume(raw:unknown,now=Date.now()){
  if(typeof raw!=="string"||raw.length>8192)return undefined;
  try {
    const result=checkpoint.safeParse(JSON.parse(raw));
    if(!result.success||result.data.at>now+5000||now-result.data.at>nativeResumeLifetime)return undefined;
    return result.data;
  }catch{return undefined;}
}
function currentIdentity():Identity|undefined{
  if(!native||logoutBlocked()||location.pathname!=="/"||location.hash||location.search)return undefined;
  const remote=(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))||null;
  if(remote!==(remoteId??null))return undefined;
  const storedGeneration=localStorage.getItem("neglegere-pos:registry");
  const generation=storedGeneration?JSON.parse(storedGeneration)?.generation??null:null;
  if(generation!==(shopGeneration??null))return undefined;
  if(!remote){
    const key="neglegere-pos:active"+(generation?":"+generation:"");
    const selected=localStorage.getItem(key);
    if((selected&&selected!==currentShopId)||sharedDestination(currentShopId)||!localShops().some(s=>s.id===currentShopId))return undefined;
  }
  const session=localStorage.getItem("pos.session");
  if(remote&&(!session||localStorage.getItem("pos.sharedScopeBlocked:"+remote)))return undefined;
  if(session&&!/^session-[a-f0-9-]{36}$/i.test(session))return undefined;
  return identity.parse({database:db.name,remote,session,logoutEpoch:localStorage.getItem(logoutEpochKey),
    shop:currentShopId,generation});
}
function sameIdentity(a:Identity,b:Identity){return a.database===b.database&&a.remote===b.remote&&a.session===b.session&&a.logoutEpoch===b.logoutEpoch&&a.shop===b.shop&&a.generation===b.generation;}
export function nativeResumeScope():{scope:Identity;role:z.infer<typeof role>}|undefined{
  try{
    const scope=currentIdentity();if(!scope)return;
    if(!scope.remote)return {scope,role:"local"};
    const state=useShared.getState(),active=state.active;
    if(!active||active.id!==scope.remote||!state.account?.stores.some(s=>s.id===scope.remote&&s.role===active.role)||
       state.offline||state.error||state.syncError||state.pendingCount||state.syncingInitial||
       localStorage.getItem("pos.sharedConfirmedRole:"+scope.remote)!==active.role)return;
    return {scope,role:active.role};
  }catch{return undefined;}
}
export function nativeResumeDecision(saved:NativeResumeCheckpoint):"ready"|"waiting"|"reject"{
  try{
    const scope=currentIdentity();if(!scope||!sameIdentity(scope,saved.scope))return "reject";
    if(scope.remote){
      const state=useShared.getState();
      if(state.error||state.offline||state.syncError||state.pendingCount)return "reject";
      if(!state.active||!state.account)return "waiting";
    }
    const current=nativeResumeScope();
    return current&&current.role===saved.role?"ready":"reject";
  }catch{return "reject";}
}
export function nativeResumeSameScope(saved:NativeResumeCheckpoint,current:ReturnType<typeof nativeResumeScope>){
  return !!current&&sameIdentity(saved.scope,current.scope)&&saved.role===current.role;
}
export function makeNativeCheckpoint(tab:number,top:number,product?:NativeProductView,sales?:NativeSalesView){
  const current=nativeResumeScope();if(!current)return;
  const view=tab===0&&product?productView.safeParse(product):undefined;
  // Invalid or oversized input is not truncated into a different search.
  const parsed=checkpoint.safeParse({version:1,at:Date.now(),scope:current.scope,role:current.role,
    tab,top:tab===2||view?.success===false?0:Math.max(0,Math.min(10000000,top)),
    product:view?.success?view.data:undefined,sales:tab===3?sales:undefined});
  return parsed.success?parsed.data:undefined;
}
/** The actual search text is only stored in native protected device storage,
 * not localStorage, analytics, backups, browser history, or any API request. */
export function readNativeLaunch(){
  if(!native)return undefined;
  const raw=native.resumeCheckpoint;
  if(raw===undefined)return undefined; // First upgraded launch: legacy tab fallback.
  const saved=parseNativeResume(raw);
  if(saved&&nativeResumeDecision(saved)!=="reject")return {saved};
  return {saved:undefined};
}
export function persistNativeResume(value:NativeResumeCheckpoint|undefined){
  if(native)void native.saveResumeCheckpoint(value?JSON.stringify(value):undefined).catch(()=>{});
}
